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

import { randomUUID } from 'node:crypto';
import { AppError, TRAITS } from './cdd.js';
import { computeEngagement, POINTS, recommend } from './engagement.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Routes for the developer view. They read and change only the caller's own session and never return
 * tokens, secrets or cookie values.
 */
export function registerDevRoutes(app, { cfg, profiles, newsletter, endSession, requireCsrf }) {
  app.get('/api/dev/state', async (req, res, next) => {
    try {
      const { session } = req;
      let profile = null;
      let profileError = null;
      let scoring = null;
      if (profiles.activeId(session)) {
        try {
          const p = await profiles.readProfile(session);
          const mine = new Set(session.linkedGuests || []);
          profile = {
            profileId: p.profile_id,
            userId: p.user_id || null,
            traits: p.traits || {},
            identityAttributes: p.identity_attributes || {},
            mergedTo: p.merged_to || null,
            guestBecameAccount: mine.has(p.profile_id),
            linkedProfiles: (p.merged_from || []).map((m) => ({ profileId: m.profile_id, reason: m.reason, thisBrowser: mine.has(m.profile_id) })),
          };
          if (session.consent === true) {
            const derived = computeEngagement(p.traits);
            scoring = {
              derived: derived.score,
              stored: Number.isInteger(p.traits?.[TRAITS.score]) ? p.traits[TRAITS.score] : null,
              points: POINTS,
              items: derived.items.filter((i) => i.points > 0),
              recommendations: recommend(p.traits),
            };
          }
        } catch {
          profileError = 'The profile could not be read';
        }
      }
      res.json({
        session: {
          state: session.user ? 'signed in' : 'guest',
          consent: session.consent ?? null,
          newsletter: session.newsletter?.subscribed === true,
          unify: session.user ? session.unify || 'done' : 'none',
          guestProfileId: session.guest?.profileId || null,
        },
        matching: cfg.emailMatching ? (session.user ? 'signed-in' : 'available') : 'not-local',
        reviewQueue: cfg.local,
        profile,
        profileError,
        scoring,
        trace: traceFor(session).list(),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/dev/trace/clear', requireCsrf, (req, res) => {
    traceFor(req.session).clear();
    res.json({ ok: true });
  });

  app.post('/api/dev/email-matching', requireCsrf, async (req, res, next) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress)) throw new AppError(403, 'Email matching is available only on the computer running the app');
      await newsletter.submitForMatching(req.session, req.body?.email);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Ends the session only. Nothing is deleted in CDD or the Identity Server.
  app.post('/api/dev/reset', requireCsrf, async (req, res, next) => {
    try {
      res.json({ redirect: await endSession(req, res) });
    } catch (err) {
      next(err);
    }
  });
}

const SENSITIVE = /^(authorization|cookie|set-cookie|access_token|id_token|refresh_token|client_secret|client_assertion|code_verifier|anonymous_profile_tracker|password|token|secret)$/i;
const MAX_ENTRIES = 50;
const MAX_BODY_CHARS = 4000;

function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 8) return '…';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? '•••' : redact(v, depth + 1)]));
  }
  return value;
}

function clip(value) {
  if (value === undefined) return undefined;
  const text = JSON.stringify(value);
  return text.length > MAX_BODY_CHARS ? { truncated: true, preview: text.slice(0, MAX_BODY_CHARS) } : value;
}

/** A bounded log of the CDD calls made for one visitor, kept in that visitor's server-side session. */
export function traceFor(session) {
  const entries = () => (session.trace ??= []);
  const push = (entry) => {
    const list = entries();
    list.push({ id: randomUUID(), ts: Date.now(), ...entry });
    if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
  };
  return {
    call({ action, method, path, status, ms, request, response }) {
      push({ kind: 'call', action, method, path, status, ms, request: clip(redact(request)), response: clip(redact(response)) });
    },
    note(text) {
      push({ kind: 'note', action: text });
    },
    list: () => [...entries()],
    clear() {
      session.trace = [];
    },
  };
}
