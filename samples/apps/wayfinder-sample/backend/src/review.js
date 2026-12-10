/*
 * Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
 *
 * Choreo Labs licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { randomBytes } from 'node:crypto';
import express from 'express';
import session from 'express-session';
import { createAuth } from './auth.js';
import { AppError, CddError, REVIEW_SCOPES, createCddClient } from './cdd.js';

const COOKIE = 'wayfinder.admin';
const TTL_MS = 30 * 60 * 1000;
const PATHS = ['/api/admin', '/admin/login', '/admin/callback'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const DECISIONS = new Set(['APPROVED', 'REJECTED']);

/** The review page is an API resource with two permissions (scopes) that application roles grant. Setup registers them. */
export const REVIEW_API = { identifier: 'wayfinder-sample-review-queue', name: 'Wayfinder sample review queue' };
export const PERMISSIONS = {
  view: { name: 'wayfinder_reviews:view', displayName: 'View review tasks', description: 'See the pairs of profiles waiting for review.' },
  decide: { name: 'wayfinder_reviews:decide', displayName: 'Decide review tasks', description: 'Merge a pair of profiles or keep them separate.' },
};
export const ROLES = {
  administrator: { name: 'Review administrator', permissions: [PERMISSIONS.view.name, PERMISSIONS.decide.name] },
  viewer: { name: 'Review viewer', permissions: [PERMISSIONS.view.name] },
};
const ALL_PERMISSIONS = Object.values(PERMISSIONS).map((p) => p.name);

/** Returns identity attributes only. Reviewers compare who the profiles belong to, not what the visitors did. */
function summarize(profile) {
  if (!profile) return null;
  const ia = profile.identity_attributes || {};
  return {
    id: profile.profile_id,
    account: Boolean(profile.user_id),
    email: typeof ia.emailaddress === 'string' ? ia.emailaddress : null,
    name: [ia.givenname, ia.lastname].filter((v) => typeof v === 'string' && v).join(' ')
      || (typeof ia.displayName === 'string' ? ia.displayName : null)
      || (typeof ia.username === 'string' ? ia.username : null),
    createdAt: profile.meta?.created_at || null,
  };
}

function summarizeTask(task, profiles) {
  const rules = (task.explanation?.rules || []).map((r) => ({
    name: r.rule_name, attribute: r.attribute_type, method: r.unification_method, verdict: r.verdict, score: typeof r.score === 'number' ? r.score : null, primary: Boolean(r.primary),
  }));
  return {
    id: task.id,
    createdAt: task.created_at,
    reasons: (task.explanation?.reasons || []).map((r) => r.code),
    rules,
    incoming: summarize(profiles.get(task.incoming_profile_id)),
    candidate: summarize(profiles.get(task.candidate_profile_id)),
  };
}

/**
 * The review queue page. It has its own sign-in client, session cookie and CDD application, so nothing a customer
 * session holds can reach it. At sign-in it asks for both review permissions; the Identity Server grants only those
 * the user's roles hold. Every request must come from this machine and this app's origin.
 */
export function createReviewQueue(cfg, { requireCsrf }) {
  const { review } = cfg;
  const origin = new URL(cfg.appBaseUrl).origin;
  const auth = createAuth(cfg, { oidc: review.oidc, redirectPath: '/admin/callback', forceLogin: true, scopes: ALL_PERMISSIONS });
  const cdd = createCddClient(cfg.isBaseUrl, review.cdd, REVIEW_SCOPES);
  const router = express.Router();

  const notFound = (res) => res.status(404).json({ message: 'Not found' });
  router.use(PATHS, (req, res, next) => {
    if (!cfg.fuzzyMatching) return res.status(404).json({ message: 'The review queue is turned off. To turn it on, see the README.' });
    if (!cfg.local || !LOOPBACK.has(req.socket.remoteAddress)) {
      return res.status(404).json({ message: 'The review queue is available only on the computer running the app, at a localhost address.' });
    }
    const fromOrigin = req.get('origin');
    if (fromOrigin && fromOrigin !== origin) return res.status(403).json({ message: 'Request rejected' });
    next();
  });
  router.use(PATHS, session({
    name: COOKIE,
    secret: cfg.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: cfg.secureCookies, maxAge: TTL_MS },
  }));
  router.use('/api/admin', express.json({ limit: '2kb' }));

  const regenerate = (req) => new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
  const destroy = (req) => new Promise((resolve) => req.session.destroy(() => resolve()));
  const save = (req) => new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
  // A role change takes effect at the next sign-in, at most TTL_MS later.
  const granted = (req) => {
    const a = req.session?.admin;
    return a && Date.now() - a.at < TTL_MS ? a.permissions : [];
  };
  const requirePermission = (permission) => (req, res, next) => {
    const have = granted(req);
    if (!have.length) return res.status(401).json({ message: 'Sign in to review matches' });
    if (!have.includes(permission)) return res.status(403).json({ message: 'Your role does not allow this' });
    next();
  };

  router.get('/admin/login', async (req, res) => {
    try {
      const url = await auth.authorizationUrl(req.session);
      await save(req);
      res.redirect(url.href);
    } catch (err) {
      console.error('Review sign-in could not start:', err.message);
      res.redirect('/admin?error=signin');
    }
  });

  router.get('/admin/callback', async (req, res) => {
    try {
      const user = await auth.complete(req.session, new URL(req.originalUrl, cfg.appBaseUrl));
      // Granted scopes come from the token response, received directly from the Identity Server.
      const permissions = ALL_PERMISSIONS.filter((p) => user.scopes.includes(p));
      if (!permissions.includes(PERMISSIONS.view.name)) {
        await destroy(req);
        res.clearCookie(COOKIE);
        return res.redirect('/admin?error=denied');
      }
      await regenerate(req);
      Object.assign(req.session, { admin: { sub: user.sub, permissions, at: Date.now() }, csrf: randomBytes(32).toString('hex') });
      await save(req);
      res.redirect('/admin');
    } catch (err) {
      console.error('Review sign-in failed:', err.message);
      res.redirect('/admin?error=signin');
    }
  });

  router.get('/api/admin/session', (req, res) => {
    req.session.csrf ??= randomBytes(32).toString('hex');
    const permissions = granted(req);
    res.json({ signedIn: permissions.length > 0, canDecide: permissions.includes(PERMISSIONS.decide.name), csrfToken: req.session.csrf });
  });

  const failure = (err) => {
    if (err instanceof AppError) return err;
    if (err instanceof CddError) {
      if (err.status === 409) return new AppError(409, 'This match was already decided, or one of the profiles changed. Refresh the list.');
      if (err.status === 404) return new AppError(404, 'This review task no longer exists. Refresh the list.');
    }
    console.error(`Review queue request failed: ${err.status || ''} ${err.code || err.message}`);
    return new AppError(502, 'The review queue is unavailable right now');
  };

  router.get('/api/admin/reviews', requirePermission(PERMISSIONS.view.name), async (req, res, next) => {
    try {
      const tasks = await cdd.listReviewTasks();
      const ids = [...new Set(tasks.flatMap((t) => [t.incoming_profile_id, t.candidate_profile_id]).filter((id) => UUID.test(id || '')))];
      const read = await Promise.all(ids.map((id) => cdd.getProfile(null, id).then((p) => [id, p]).catch(() => [id, null])));
      const profiles = new Map(read);
      res.json({ tasks: tasks.map((t) => summarizeTask(t, profiles)) });
    } catch (err) {
      next(failure(err));
    }
  });

  router.post('/api/admin/reviews/:id/resolve', requirePermission(PERMISSIONS.decide.name), requireCsrf, async (req, res, next) => {
    try {
      const { decision, notes } = req.body || {};
      if (!UUID.test(req.params.id) || !DECISIONS.has(decision) || (notes !== undefined && (typeof notes !== 'string' || notes.length > 500))) throw new AppError(400, 'Invalid request');
      await cdd.resolveReviewTask(req.params.id, decision, notes?.trim() || undefined);
      console.log(`Review task ${req.params.id} ${decision.toLowerCase()}`);
      res.json({ ok: true });
    } catch (err) {
      next(failure(err));
    }
  });

  router.post('/api/admin/logout', requireCsrf, async (req, res) => {
    await destroy(req);
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });

  router.use('/api/admin', (req, res) => notFound(res));
  return router;
}
