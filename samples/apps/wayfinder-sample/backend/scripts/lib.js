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

import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRAITS, createCddClient } from '../src/cdd.js';
import { urlSetting } from '../src/config.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STATE_FILE = `${ROOT}.setup-state.json`;
const ENV_FILE = `${ROOT}.env`;

export const APP_NAMES = {
  web: 'Wayfinder sample - web',
  m2m: 'Wayfinder sample - CDD access',
  setup: 'Wayfinder sample - temporary setup',
  adminWeb: 'Wayfinder sample - admin sign-in',
  review: 'Wayfinder sample - review queue',
};

// The connector path segments are base64 for "User Onboarding" and "self-sign-up".
export const SELF_SIGN_UP = '/api/server/v1/identity-governance/VXNlciBPbmJvYXJkaW5n/connectors/c2VsZi1zaWduLXVw';
export const EMAIL_PROPERTY = 'identity_attributes.emailaddress';

export const SCHEMA_ATTRIBUTES = [
  { attribute_name: `traits.${TRAITS.viewed}`, display_name: 'Viewed destinations', value_type: 'string', multi_valued: true, merge_strategy: 'combine' },
  { attribute_name: `traits.${TRAITS.saved}`, display_name: 'Saved destinations', value_type: 'string', multi_valued: true, merge_strategy: 'combine' },
  { attribute_name: `traits.${TRAITS.explored}`, display_name: 'Explored destinations', value_type: 'string', multi_valued: true, merge_strategy: 'combine' },
  { attribute_name: `traits.${TRAITS.cabin}`, display_name: 'Preferred cabin', value_type: 'string', multi_valued: false, merge_strategy: 'overwrite' },
];
export const NEWSLETTER_ATTRIBUTE = { attribute_name: `traits.${TRAITS.email}`, display_name: 'Newsletter email', value_type: 'string', multi_valued: false, merge_strategy: 'overwrite' };

/** Scopes the running app must not hold. Setup and cleanup use them through a temporary application. */
export const SETUP_SCOPES = [
  'internal_cds_profile_schema_view',
  'internal_cds_profile_schema_create',
  'internal_cds_consent_category_view',
  'internal_cds_consent_category_create',
  'internal_cds_consent_category_update',
  'internal_cds_unification_rule_view',
  'internal_cds_unification_rule_create',
];
export const CLEANUP_SCOPES = ['internal_cds_unification_rule_view', 'internal_cds_unification_rule_delete'];

export const note = (text) => console.log(`  ${text}`);
export const step = (text) => console.log(`\n${text}`);

export function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

/** Writes `values` to .env, created from .env.example if missing. Keeps set values, except keys in `overwrite`. */
export function mergeEnvFile(values, overwrite = []) {
  const fresh = !existsSync(ENV_FILE);
  const lines = readFileSync(fresh ? `${ROOT}.env.example` : ENV_FILE, 'utf8').split('\n');
  const applied = [];
  const left = [];
  const remaining = new Map(Object.entries(values));
  for (const [i, line] of lines.entries()) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!m || !remaining.has(m[1])) continue;
    if (fresh || m[2].trim() === '' || (overwrite.includes(m[1]) && m[2] !== remaining.get(m[1]))) {
      lines[i] = `${m[1]}=${remaining.get(m[1])}`;
      applied.push(m[1]);
    } else if (m[2] !== remaining.get(m[1])) {
      left.push(m[1]);
    }
    remaining.delete(m[1]);
  }
  for (const [k, v] of remaining) {
    lines.push(`${k}=${v}`);
    applied.push(k);
  }
  // The mode option applies only when the file is created.
  writeFileSync(ENV_FILE, lines.join('\n'), { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  return { applied, left };
}

/** Empties a client ID and secret in .env when the ID is still the one setup wrote. */
export function blankCredentials(idKey, secretKey, clientId) {
  if (!clientId || !existsSync(ENV_FILE)) return [];
  const lines = readFileSync(ENV_FILE, 'utf8').split('\n');
  if (!lines.includes(`${idKey}=${clientId}`)) return [];
  const keys = [idKey, secretKey];
  writeFileSync(ENV_FILE, lines.map((line) => (keys.some((k) => line.startsWith(`${k}=`)) ? `${line.split('=')[0]}=` : line)).join('\n'), { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  return keys;
}

/** Empties .env values that still equal the given ones (credentials of an application that was just removed). */
export function blankEnvValues(expected) {
  if (!existsSync(ENV_FILE)) return [];
  const blanked = [];
  const lines = readFileSync(ENV_FILE, 'utf8').split('\n').map((line) => {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!m || !expected[m[1]] || m[2] !== expected[m[1]]) return line;
    blanked.push(m[1]);
    return `${m[1]}=`;
  });
  writeFileSync(ENV_FILE, lines.join('\n'), { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  return blanked;
}

function createAdminClient(isBaseUrl, username, password) {
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(`${isBaseUrl}${path}`, {
        method,
        headers: { Authorization: authorization, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      const untrusted = /SELF_SIGNED|UNABLE_TO_VERIFY|CERT/.test(`${err.cause?.code}`);
      throw new Error(`Cannot reach the Identity Server at ${isBaseUrl}.${untrusted ? ' Its certificate is not trusted: export NODE_EXTRA_CA_CERTS (see the README).' : ''}`);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, location: res.headers.get('location') || '' };
  }
  // Throws instead of exiting, so a caller can still remove what it created.
  const must = (r, what) => {
    if (r.status >= 300) throw new Error(`${what} failed (${r.status}${r.data?.description ? `: ${r.data.description}` : ''})`);
    return r;
  };

  return {
    call,
    must,
    async findApp(name) {
      const r = must(await call('GET', `/api/server/v1/applications?filter=${encodeURIComponent(`name eq ${name}`)}`), 'Looking up an application');
      return (r.data?.applications || []).find((a) => a.name === name) || null;
    },
    async oidc(appId) {
      return must(await call('GET', `/api/server/v1/applications/${appId}/inbound-protocols/oidc`), 'Reading an application').data;
    },
    deleteApp: (appId) => call('DELETE', `/api/server/v1/applications/${appId}`),
    async authorizedScopes(appId) {
      const r = must(await call('GET', `/api/server/v1/applications/${appId}/authorized-apis`), 'Reading authorized APIs');
      return new Set((r.data || []).flatMap((a) => (a.authorizedScopes || []).map((s) => s.name)));
    },
    /** Authorizes CDD scopes, grouped by the API resource that owns each one. Skips scopes already authorized. */
    async authorize(appId, scopes) {
      const have = await this.authorizedScopes(appId);
      scopes = scopes.filter((s) => !have.has(s));
      if (!scopes.length) return;
      const resources = must(await call('GET', '/api/server/v1/api-resources?limit=200'), 'Listing API resources').data?.apiResources || [];
      const owners = {};
      for (const resource of resources.filter((a) => a.identifier.startsWith('/cds/api/v1/'))) {
        const owned = must(await call('GET', `/api/server/v1/api-resources/${resource.id}/scopes`), 'Listing scopes').data || [];
        for (const s of owned) owners[s.name] = resource.id;
      }
      const byResource = {};
      for (const s of scopes) {
        if (!owners[s]) throw new Error(`The scope ${s} is not registered in the Identity Server. Is Customer Data Directory enabled?`);
        (byResource[owners[s]] ??= []).push(s);
      }
      const authorized = new Set((must(await call('GET', `/api/server/v1/applications/${appId}/authorized-apis`), 'Reading authorized APIs').data || []).map((a) => a.id));
      for (const [id, list] of Object.entries(byResource)) {
        if (authorized.has(id)) throw new Error(`Some scopes of an API resource are not authorized: ${list.join(', ')}. Authorize them in the Console.`);
        must(await call('POST', `/api/server/v1/applications/${appId}/authorized-apis`, { id, policyIdentifier: 'RBAC', scopes: list }), 'Authorizing CDD scopes');
      }
    },
  };
}

/** What setup and cleanup share: the endpoints, the admin client and the record of what setup created. */
export function createContext(command) {
  const env = process.env;
  if (!env.IS_ADMIN_USERNAME || !env.IS_ADMIN_PASSWORD) {
    fail(`Set IS_ADMIN_USERNAME and IS_ADMIN_PASSWORD for this command (see the README), then run: npm run ${command}`);
  }
  const isBaseUrl = urlSetting(env, 'IS_BASE_URL');
  const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
  return {
    env,
    isBaseUrl,
    appBaseUrl: urlSetting(env, 'APP_BASE_URL'),
    cddBaseUrl: urlSetting(env, 'CDD_BASE_URL'),
    admin: createAdminClient(isBaseUrl, env.IS_ADMIN_USERNAME, env.IS_ADMIN_PASSWORD),
    state,
    save: () => writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 }),
  };
}

/** Creates a machine-to-machine application that CDD accepts: JWT access tokens with the iam-cds audience. */
export async function createAccessApp(ctx, name, description, scopes, onCreated) {
  const { admin } = ctx;
  const r = admin.must(await admin.call('POST', '/api/server/v1/applications', {
    name,
    description,
    templateId: 'm2m-application',
    inboundProtocolConfiguration: { oidc: { grantTypes: ['client_credentials'], accessToken: { type: 'JWT', applicationAccessTokenExpiryInSeconds: 3600, userAccessTokenExpiryInSeconds: 3600 } } },
  }), `Creating "${name}"`);
  const id = r.location.split('/').pop();
  onCreated(id);
  return { id, oidc: await configureAccessApp(ctx, id, name, scopes) };
}

/** Gives an application JWT access tokens with the iam-cds audience and the scopes. Safe to run again. */
export async function configureAccessApp(ctx, id, name, scopes) {
  const { admin } = ctx;
  const oidc = await admin.oidc(id);
  if (oidc.accessToken?.type !== 'JWT' || !(oidc.idToken?.audience || []).includes('iam-cds')) {
    oidc.accessToken = { ...oidc.accessToken, type: 'JWT' };
    // The Identity Server applies this audience list to JWT access tokens too.
    oidc.idToken = { ...oidc.idToken, audience: [...new Set([...(oidc.idToken?.audience || []), 'iam-cds'])] };
    delete oidc.clientSecret;
    delete oidc.state;
    admin.must(await admin.call('PUT', `/api/server/v1/applications/${id}/inbound-protocols/oidc`, oidc), `Configuring "${name}"`);
  }
  await admin.authorize(id, scopes);
  return admin.oidc(id);
}

function createSetupClient(ctx, { clientId, clientSecret }, scopes) {
  const client = createCddClient(ctx.isBaseUrl, { baseUrl: ctx.cddBaseUrl, clientId, clientSecret }, scopes);
  const call = (method, path, body) => client.request(null, method, path, { body });
  const list = (data, key) => (Array.isArray(data) ? data : data?.[key] || []);
  return {
    listConsentCategories: () => client.listConsentCategories(),
    listTraitAttributes: async () => list(await call('GET', '/profile-schema/traits'), 'attributes'),
    createTraitAttributes: (attributes) => call('POST', '/profile-schema/traits', attributes),
    createConsentCategory: (body) => call('POST', '/consent-categories', body),
    updateConsentCategory: (id, body) => call('PUT', `/consent-categories/${encodeURIComponent(id)}`, body),
    listUnificationRules: async () => list(await call('GET', '/unification-rules'), 'rules'),
    createUnificationRule: (body) => call('POST', '/unification-rules', body),
    deleteUnificationRule: (id) => call('DELETE', `/unification-rules/${encodeURIComponent(id)}`),
  };
}

/**
 * Runs `fn` with a CDD client of a short-lived application that holds `scopes`, then deletes the application.
 * It is recorded first, so cleanup can remove it if this process is interrupted.
 */
export async function withTemporaryApp(ctx, scopes, fn) {
  const { admin, state } = ctx;
  const existing = await admin.findApp(APP_NAMES.setup);
  if (existing) {
    if (state.setupApp?.id !== existing.id) throw new Error(`"${APP_NAMES.setup}" exists but was not created by setup. Delete it in the Console, then try again.`);
    // Stops here if the old application is still there, so its record is kept for the next run.
    const removed = await admin.deleteApp(existing.id);
    if (removed.status !== 404) admin.must(removed, `Removing the previous "${APP_NAMES.setup}"`);
  }
  let id;
  try {
    const app = await createAccessApp(ctx, APP_NAMES.setup, 'Temporary application for the Wayfinder sample scripts.', scopes, (created) => {
      id = created;
      state.setupApp = { id, name: APP_NAMES.setup, created: true };
      ctx.save();
    });
    return await fn(createSetupClient(ctx, app.oidc, scopes));
  } finally {
    // Also runs when provisioning failed after the application was created.
    const removed = id ? await admin.deleteApp(id) : { status: 404 };
    if (removed.status < 300 || removed.status === 404) {
      delete state.setupApp;
      ctx.save();
    } else {
      note('! Could not remove the temporary application. Run "npm run cleanup" to retry.');
    }
  }
}
