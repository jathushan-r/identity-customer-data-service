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

export const RUNTIME_SCOPES = [
  'internal_cds_profile_create',
  'internal_cds_profile_view',
  'internal_cds_profile_update',
  'internal_cds_profile_link',
  'internal_cds_profile_consent_view',
  'internal_cds_profile_consent_update',
  'internal_cds_consent_category_view',
];

export const REVIEW_SCOPES = ['internal_cds_identity_resolution_view', 'internal_cds_identity_resolution_update', 'internal_cds_profile_view'];

export const TRAITS = {
  viewed: 'viewed_destinations',
  saved: 'saved_destinations',
  explored: 'explored_destinations',
  cabin: 'preferred_cabin',
  score: 'engagement_score',
  email: 'email_subscription',
};

/** An error whose message is safe to show to the visitor. */
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class CddError extends Error {
  constructor(status, code, message) {
    super(message || `CDD request failed (${status})`);
    this.status = status;
    this.code = code || '';
  }
}

const unreachable = (err, what) => {
  const untrusted = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(`${err.cause?.code}`);
  return new CddError(0, 'UNREACHABLE', untrusted ? `The certificate of ${what} is not trusted. Set NODE_EXTRA_CA_CERTS and restart.` : `${what} could not be reached`);
};

const queues = new Map();

/**
 * Runs `fn` after earlier calls with the same key finish. Trait lists are written back whole, so overlapping
 * read-modify-write calls would lose updates. This protects one server process only.
 */
export function withLock(key, fn) {
  const run = (queues.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run;
}

const list = (data, ...keys) => (Array.isArray(data) ? data : keys.map((key) => data?.[key]).find(Array.isArray) || []);

/**
 * A CDD client that authenticates with client credentials. Tokens stay on the server.
 * Each method takes an optional `log` callback that records the call for the developer view.
 */
export function createCddClient(isBaseUrl, { baseUrl, clientId, clientSecret }, scopes = RUNTIME_SCOPES) {
  const timeout = () => AbortSignal.timeout(10_000);
  let cached;
  let inflight;

  async function fetchToken(log) {
    const started = Date.now();
    const basic = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    let res;
    try {
      res = await fetch(`${isBaseUrl}/oauth2/token`, {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', scope: scopes.join(' ') }),
        signal: timeout(),
      });
    } catch (err) {
      log?.({ action: 'Get access token', method: 'POST', path: '/oauth2/token', status: 0, ms: Date.now() - started });
      throw unreachable(err, 'the Identity Server');
    }
    const data = await res.json().catch(() => ({}));
    log?.({ action: 'Get access token', method: 'POST', path: '/oauth2/token', status: res.status, ms: Date.now() - started, response: { scope: data.scope, expires_in: data.expires_in } });
    if (!res.ok || !data.access_token) throw new CddError(res.status, data.error || 'TOKEN', 'The CDD access token could not be obtained');
    cached = { token: data.access_token, expiresAt: Date.now() + Math.max(1, (data.expires_in || 3600) - 60) * 1000 };
    return cached.token;
  }

  async function token(log) {
    if (cached?.expiresAt > Date.now()) return cached.token;
    inflight ??= fetchToken(log).finally(() => { inflight = null; });
    return inflight;
  }

  async function request(log, method, path, { query, body, action, retried = false } = {}) {
    const started = Date.now();
    const qs = query ? `?${new URLSearchParams(query)}` : '';
    const accessToken = await token(log);
    const shownPath = path + qs.replace(/consentCategoryId=[^&]+/, 'consentCategoryId=…');
    let res;
    try {
      res = await fetch(`${baseUrl}${path}${qs}`, {
        method,
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: timeout(),
      });
    } catch (err) {
      log?.({ action, method, path: shownPath, status: 0, ms: Date.now() - started, request: body });
      throw unreachable(err, 'CDD');
    }
    if (res.status === 401 && !retried) {
      cached = null;
      return request(log, method, path, { query, body, action, retried: true });
    }
    const data = await res.json().catch(() => null);
    // Error bodies can contain another profile's data, so keep only the code.
    const failure = res.ok ? null : { code: data?.code || data?.error_code };
    log?.({ action, method, path: shownPath, status: res.status, ms: Date.now() - started, request: body, response: failure || data });
    if (failure) throw new CddError(res.status, failure.code);
    return data;
  }

  const profilePath = (id) => `/profiles/${encodeURIComponent(id)}`;
  return {
    request,
    createGuestProfile: (log, action = 'Create guest profile') => request(log, 'POST', '/profiles', { body: {}, action }),
    getProfile: (log, id, categoryId, action = 'Read profile') =>
      request(log, 'GET', profilePath(id), { query: categoryId ? { consentCategoryId: categoryId } : undefined, action }),
    updateProfile: (log, id, body, categoryId, action = 'Update profile') =>
      request(log, 'PATCH', profilePath(id), { query: { consentCategoryId: categoryId }, body, action }),
    getConsents: async (log, id) => list(await request(log, 'GET', `${profilePath(id)}/consents`, { action: 'Read consent' }), 'consents'),
    setConsent(log, id, categoryId, consented, action = consented ? 'Record consent' : 'Withdraw consent') {
      return withLock(`consent:${id}`, async () => {
        // CDD replaces the whole consent list, so merge with what is there to keep other categories intact.
        const current = list(await request(null, 'GET', `${profilePath(id)}/consents`), 'consents');
        const body = [
          ...current.filter((r) => r.category_identifier !== categoryId).map(({ category_identifier, is_consented }) => ({ category_identifier, is_consented })),
          { category_identifier: categoryId, is_consented: consented },
        ];
        return request(log, 'PUT', `${profilePath(id)}/consents`, { body, action });
      });
    },
    link: (log, profileId, userId) =>
      request(log, 'POST', '/profiles/link', { body: { profile_id: profileId, user_id: userId }, action: 'Link guest profile to user' }),
    async findByUser(log, userId) {
      const data = await request(log, 'GET', '/profiles', { query: { filter: `user_id eq ${userId}` }, action: 'Find the profile of the user' });
      return list(data, 'profiles').filter((p) => p.user_id === userId);
    },
    listConsentCategories: async (log) => list(await request(log, 'GET', '/consent-categories', { action: 'List consent categories' }), 'consent_categories', 'categories'),
    listReviewTasks: async () => list(await request(null, 'GET', '/identity-resolution/review-tasks', { query: { page_size: '20' } }), 'tasks'),
    resolveReviewTask: (id, decision, notes) =>
      request(null, 'POST', `/identity-resolution/review-tasks/${encodeURIComponent(id)}/resolve`, { body: { decision, ...(notes && { notes }) } }),
  };
}
