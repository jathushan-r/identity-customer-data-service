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

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import { createAuth } from './auth.js';
import { CABINS, CABIN_LABELS, DESTINATIONS } from './catalog.js';
import { AppError, createCddClient, withLock } from './cdd.js';
import { CATEGORIES, ConfigError, loadConfig } from './config.js';
import { registerDevRoutes, traceFor } from './devtools.js';
import { createNewsletterService } from './newsletter.js';
import { createProfileService } from './profile.js';
import { createReviewQueue } from './review.js';

const DEV = process.argv.includes('--dev');
const FRONTEND = fileURLToPath(new URL('../../frontend/', import.meta.url));
const SESSION_COOKIE = 'wayfinder.sid';

let cfg;
try {
  cfg = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`\n${err.message}\n\nRun "npm run setup" first.\n`);
  process.exit(1);
}

const cdd = createCddClient(cfg.isBaseUrl, cfg.cdd);
const auth = createAuth(cfg);
const origin = new URL(cfg.appBaseUrl).origin;

const categoryIds = new Map();
async function categoryId(name) {
  if (!categoryIds.has(name)) {
    for (const c of await cdd.listConsentCategories()) categoryIds.set(c.category_name, c.category_identifier);
  }
  if (!categoryIds.has(name)) throw new AppError(503, `The consent category "${name}" is missing. Run "npm run setup".`);
  return categoryIds.get(name);
}

const profiles = createProfileService({
  cdd,
  getCategoryId: () => categoryId(CATEGORIES.personalization),
  onAccountReady: (s) => newsletter.adopt(s),
});
const newsletter = createNewsletterService({ cdd, cfg, profiles, getCategoryId: () => categoryId(CATEGORIES.newsletter) });

const app = express();
const httpServer = createHttpServer(app);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  // The development server needs inline scripts and a WebSocket, so the policy applies to the built app only.
  if (!DEV) res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  next();
});

// Mounted before the customer session, so the review page never sees a customer session.
app.use(createReviewQueue(cfg, { requireCsrf }));

const SESSION_PATHS = ['/api', '/login', '/callback', '/logout'];

// express-session saves the whole session when a request ends, so overlapping requests from one browser would
// overwrite each other's changes. Requests with the same session cookie therefore run one at a time, from
// before the session loads until after it is saved.
app.use(SESSION_PATHS, (req, res, next) => {
  const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) return next();
  withLock(`session:${cookie}`, () => new Promise((resolve) => {
    // A request whose client left while it waited has already closed, so it would never release the lock.
    if (res.destroyed) return resolve();
    res.once('finish', resolve);
    res.once('close', resolve);
    next();
  }));
});

app.use(
  SESSION_PATHS,
  session({
    name: SESSION_COOKIE,
    secret: cfg.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: cfg.secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }),
);
app.use('/api', express.json({ limit: '2kb' }));

const regenerate = (req) => new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
const destroy = (req) => new Promise((resolve) => req.session.destroy(() => resolve()));
const save = (req) => new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));

/** State-changing requests must come from this app's origin and carry the session's CSRF token. */
function requireCsrf(req, res, next) {
  const fromOrigin = req.get('origin');
  const expected = Buffer.from(req.session?.csrf || '');
  const sent = Buffer.from(req.get('x-csrf-token') || '');
  const valid = expected.length > 0 && expected.length === sent.length && timingSafeEqual(expected, sent);
  if ((fromOrigin && fromOrigin !== origin) || !valid) return res.status(403).json({ message: 'Request rejected' });
  next();
}

async function endSession(req, res) {
  const idToken = req.session.user?.idToken;
  await destroy(req);
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: cfg.secureCookies });
  return idToken ? auth.endSessionUrl(idToken) : '/';
}

const view = async (req) => ({ ...(await profiles.view(req.session)), csrfToken: req.session.csrf });

/** Wraps an async handler that changes something and answers with the updated view. */
const action = (fn) => [requireCsrf, async (req, res, next) => {
  try {
    await fn(req);
    res.json(await view(req));
  } catch (err) {
    next(err);
  }
}];

app.get('/api/destinations', (req, res) => res.json({ CABINS, CABIN_LABELS, DESTINATIONS }));

app.get('/api/me', async (req, res, next) => {
  try {
    req.session.csrf ??= randomBytes(32).toString('hex');
    await profiles.resolveUnify(req.session);
    res.json(await view(req));
  } catch (err) {
    next(err);
  }
});

app.post('/api/consent', ...action((req) => {
  if (typeof req.body?.answer !== 'boolean') throw new AppError(400, 'Invalid request');
  return profiles.setConsent(req.session, req.body.answer);
}));

app.post('/api/activity', ...action((req) => {
  const { type, value } = req.body || {};
  if (typeof type !== 'string' || typeof value !== 'string') throw new AppError(400, 'Invalid request');
  return profiles.track(req.session, { type, value });
}));

app.post('/api/newsletter', ...action((req) => newsletter.subscribe(req.session, req.body?.email)));
app.post('/api/newsletter/unsubscribe', ...action((req) => newsletter.unsubscribe(req.session)));

app.get('/login', async (req, res) => {
  if (req.session.user) return res.redirect('/');
  try {
    const url = await auth.authorizationUrl(req.session);
    await save(req);
    res.redirect(url.href);
  } catch (err) {
    console.error('Sign-in could not start:', err.message);
    res.redirect('/?error=signin');
  }
});

app.get('/callback', async (req, res) => {
  try {
    const user = await auth.complete(req.session, new URL(req.originalUrl, cfg.appBaseUrl));
    // A new session ID at sign-in prevents session fixation. The guest's state is carried over.
    const { guest, consent, trace, carried, carriedCabin, linkedGuests, newsletter: newsletterState } = req.session;
    await regenerate(req);
    Object.assign(req.session, { guest, consent, trace, carried, carriedCabin, linkedGuests, newsletter: newsletterState, user });
    traceFor(req.session).note('Signed in');
    await profiles.startUnify(req.session);
    await save(req);
    res.redirect('/?signedin=1');
  } catch (err) {
    console.error('Sign-in failed:', err.message);
    res.redirect('/?error=signin');
  }
});

app.post('/logout', requireCsrf, async (req, res, next) => {
  try {
    res.json({ redirect: await endSession(req, res) });
  } catch (err) {
    next(err);
  }
});

registerDevRoutes(app, { cfg, profiles, newsletter, endSession, requireCsrf });
app.use('/api', (req, res) => res.status(404).json({ message: 'Not found' }));

if (DEV) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({ root: FRONTEND, server: { middlewareMode: true, hmr: { server: httpServer } }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const dist = `${FRONTEND}dist`;
  if (!existsSync(dist)) {
    console.error('The app is not built. Run "npm run build" first, or use "npm run dev".');
    process.exit(1);
  }
  app.use(express.static(dist, { index: false }));
  app.use((req, res) => res.sendFile(`${dist}/index.html`));
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (!(err instanceof AppError)) console.error(`${err.name}: ${err.message}`);
  res.status(err instanceof AppError ? err.status : 500).json({ message: err instanceof AppError ? err.message : 'Something went wrong' });
});

await Promise.all(Object.values(CATEGORIES).map(categoryId)).catch((err) => console.warn(`! ${err.message}`));

httpServer.listen(cfg.port, () => console.log(`Wayfinder is running at ${cfg.appBaseUrl}`));
