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

// Prepares the Identity Server and CDD for the sample. Safe to run again: it reuses what exists and changes only
// what it created, apart from the role assignment and self-registration settings it reports. In .env it fills
// empty values and sets FUZZY_MATCHING.
import { CddError, REVIEW_SCOPES, RUNTIME_SCOPES } from '../src/cdd.js';
import { CATEGORIES, isLocal } from '../src/config.js';
import { PERMISSIONS, REVIEW_API, ROLES } from '../src/review.js';
import {
  APP_NAMES, EMAIL_PROPERTY, NEWSLETTER_ATTRIBUTE, SCHEMA_ATTRIBUTES, SELF_SIGN_UP, SETUP_SCOPES,
  configureAccessApp, createAccessApp, createContext, fail, mergeEnvFile, note, step, withTemporaryApp,
} from './lib.js';

const RULE_NAME = 'Wayfinder sample: email';
const ENABLE_SELF_SIGNUP = process.argv.includes('--enable-self-signup');
const requestedReviewer = (process.argv.find((a) => a.startsWith('--admin-user=')) || '').slice('--admin-user='.length).trim();
const FUZZY_MATCHING = process.argv.includes('--fuzzy-matching') || Boolean(requestedReviewer);

const ctx = createContext('setup');
const { admin, state, appBaseUrl, isBaseUrl, cddBaseUrl } = ctx;
const credentials = {};

const escapeRegex = (u) => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function ensureWebApp({ name, key, description, callbacks, env, roleAudience }) {
  step(`Sign-in application: ${name}`);
  let app = await admin.findApp(name);
  if (app) {
    note(`"${name}" already exists: reusing it, not changing it.`);
  } else {
    const r = admin.must(await admin.call('POST', '/api/server/v1/applications', {
      name,
      description,
      accessUrl: appBaseUrl,
      advancedConfigurations: { skipLoginConsent: true, skipLogoutConsent: true },
      ...(roleAudience && { associatedRoles: { allowedAudience: roleAudience, roles: [] } }),
      inboundProtocolConfiguration: {
        oidc: {
          grantTypes: ['authorization_code'],
          // The Identity Server takes several redirect URLs only as one regular expression.
          callbackURLs: [callbacks.length > 1 ? `regexp=(${callbacks.map(escapeRegex).join('|')})` : callbacks[0]],
          publicClient: false,
          pkce: { mandatory: true, supportPlainTransformAlgorithm: false },
        },
      },
      claimConfiguration: {
        dialect: 'LOCAL',
        requestedClaims: ['emailaddress', 'givenname', 'lastname'].map((c) => ({ claim: { uri: `http://wso2.org/claims/${c}` } })),
      },
    }), `Creating "${name}"`);
    app = { id: r.location.split('/').pop() };
    state[key] = { id: app.id, name, created: true };
    ctx.save();
    note(`Created "${name}".`);
  }
  if (roleAudience) {
    const full = admin.must(await admin.call('GET', `/api/server/v1/applications/${app.id}`), 'Reading an application').data;
    if (full?.associatedRoles?.allowedAudience !== roleAudience) {
      fail(`"${name}" does not use application roles. Set Role Audience to Application on its Roles tab in the Console, or run "npm run cleanup" and then setup again.`);
    }
  }
  const oidc = await admin.oidc(app.id);
  [credentials[env[0]], credentials[env[1]]] = [oidc.clientId, oidc.clientSecret];
  recordClientId(key, app.id, oidc.clientId);
  for (const url of callbacks) {
    if (!(oidc.callbackURLs || []).some((u) => u === url || u.includes(escapeRegex(url)))) note(`! Add ${url} to the application's authorized redirect URLs in the Console.`);
  }
  return app.id;
}

/** Records the client ID that setup writes to .env, so cleanup can empty it even after the application is gone. */
function recordClientId(key, appId, clientId) {
  if (state[key]?.id !== appId || state[key].clientId === clientId) return;
  state[key].clientId = clientId;
  ctx.save();
}

async function ensureAccessApp(name, scopes, key) {
  step(`Machine-to-machine application: ${name}`);
  const app = await admin.findApp(name);
  if (!app) {
    const made = await createAccessApp(ctx, name, 'Access to CDD for the Wayfinder sample.', scopes, (id) => {
      state[key] = { id, name, created: true };
      ctx.save();
    });
    recordClientId(key, made.id, made.oidc.clientId);
    note(`Created "${name}".`);
    return made.oidc;
  }
  if (state[key]?.id === app.id) {
    // Setup created it, so finish its configuration in case an earlier run stopped partway.
    const oidc = await configureAccessApp(ctx, app.id, name, scopes);
    recordClientId(key, app.id, oidc.clientId);
    note(`"${name}" already exists: checked its configuration.`);
    return oidc;
  }
  note(`"${name}" already exists: reusing it, not changing it.`);
  const oidc = await admin.oidc(app.id);
  const have = await admin.authorizedScopes(app.id);
  const missing = scopes.filter((s) => !have.has(s));
  if (missing.length) note(`! It is not authorized for: ${missing.join(', ')}. Authorize them in the Console.`);
  if (oidc.accessToken?.type !== 'JWT') note('! Its access token type must be JWT.');
  if (!(oidc.idToken?.audience || []).includes('iam-cds')) note('! Add iam-cds to its Audience.');
  return oidc;
}

function describeCddError(err) {
  if (!(err instanceof CddError)) return err.message;
  if (err.status === 400 && /not.?enabled/i.test(`${err.code} ${err.message}`)) return 'CDD is not enabled for this organization. Enable it in the Console first.';
  if (err.code === 'UNREACHABLE') return `${err.message} (${cddBaseUrl}).`;
  if (err.status === 409) return 'CDD returned 409. A deleted attribute name can stay unavailable for about a minute: try again shortly.';
  return `CDD returned ${err.status}${err.code ? ` (${err.code})` : ''}.`;
}

const CONSENT_SPECS = [
  { stateKey: 'category', name: CATEGORIES.personalization, purpose: 'personalization', attributes: SCHEMA_ATTRIBUTES, coverage: SCHEMA_ATTRIBUTES.map((a) => a.attribute_name) },
  // CDD accepts only the purposes profiling, personalization and destination, so the newsletter uses destination.
  { stateKey: 'newsletterCategory', name: CATEGORIES.newsletter, purpose: 'destination', attributes: [NEWSLETTER_ATTRIBUTE], coverage: [EMAIL_PROPERTY, NEWSLETTER_ATTRIBUTE.attribute_name] },
];

async function ensureAttributes(cdd) {
  step('CDD profile attributes');
  const existing = new Map((await cdd.listTraitAttributes()).map((a) => [a.attribute_name, a]));
  const wanted = CONSENT_SPECS.flatMap((s) => s.attributes);
  for (const want of wanted.filter((a) => existing.has(a.attribute_name))) {
    const have = existing.get(want.attribute_name);
    const same = have.value_type === want.value_type && Boolean(have.multi_valued) === want.multi_valued && have.merge_strategy === want.merge_strategy;
    note(same ? `${want.attribute_name}: already defined.` : `! ${want.attribute_name} exists with a different definition. The sample expects ${want.value_type}, multi_valued=${want.multi_valued}, ${want.merge_strategy}.`);
  }
  const missing = wanted.filter((a) => !existing.has(a.attribute_name));
  if (!missing.length) return;
  const created = await cdd.createTraitAttributes(missing);
  state.schema = { created: [...(state.schema?.created || []), ...(created || []).map((a) => ({ id: a.attribute_id, name: a.attribute_name }))] };
  ctx.save();
  note(`Created ${missing.map((a) => a.attribute_name).join(', ')}.`);
}

async function ensureCategory(cdd, spec) {
  step(`CDD consent category: ${spec.name}`);
  const category = (await cdd.listConsentCategories()).find((c) => c.category_name === spec.name);
  if (!category) {
    const made = await cdd.createConsentCategory({ category_name: spec.name, purpose: spec.purpose, attributes: spec.coverage.map((attribute_name) => ({ attribute_name })) });
    state[spec.stateKey] = { id: made.category_identifier, name: spec.name };
    ctx.save();
    return note('Created.');
  }
  const covered = new Set((category.attributes || []).map((a) => a.attribute_name));
  const gap = spec.coverage.filter((n) => !covered.has(n));
  if (!gap.length) return note('Already defined.');
  if (state[spec.stateKey]?.id !== category.category_identifier) {
    return note(`! It exists but does not cover ${gap.join(', ')}. Setup did not create it, so add them in the Console.`);
  }
  // A PUT replaces the whole category, so send its current attributes plus the missing ones.
  await cdd.updateConsentCategory(category.category_identifier, {
    category_name: category.category_name,
    purpose: category.purpose,
    ...(category.destinations?.length && { destinations: category.destinations }),
    attributes: [...covered, ...gap].map((attribute_name) => ({ attribute_name })),
  });
  note(`Added ${gap.join(', ')}.`);
}

async function ensureEmailRule(cdd) {
  step('Email matching rule');
  const rules = await cdd.listUnificationRules();
  const onEmail = rules.filter((r) => r.property_name === EMAIL_PROPERTY);
  const compatible = onEmail.find((r) => r.is_active && r.attribute_type === 'EMAIL' && r.unification_method === 'fuzzy');
  if (compatible) return note(`Reusing "${compatible.rule_name}" without changes.`);
  if (onEmail.length) return note('! An inactive or non-fuzzy email rule exists. No rule was created; review it in the Console (Customer Data > Settings).');
  const priority = Math.max(0, ...rules.map((r) => Number(r.priority) || 0)) + 1;
  try {
    const made = await cdd.createUnificationRule({ rule_name: RULE_NAME, property_name: EMAIL_PROPERTY, priority, is_active: true, attribute_type: 'EMAIL', unification_method: 'fuzzy' });
    state.rule = { id: made.rule_id, name: RULE_NAME, created: true };
    ctx.save();
    note(`Created "${RULE_NAME}" (fuzzy email matching, after the existing rules).`);
  } catch (err) {
    if (err instanceof CddError && err.status === 400) {
      throw new Error(`${describeCddError(err)} If fuzzy matching is off, set identity_resolution.fuzzy_matching_enabled: true in CDD's deployment.yaml and restart CDD.`);
    }
    throw err;
  }
}

async function ensureReviewApi() {
  step(`API resource: ${REVIEW_API.name}`);
  const filter = encodeURIComponent(`identifier eq ${REVIEW_API.identifier}`);
  const r = admin.must(await admin.call('GET', `/api/server/v1/api-resources?filter=${filter}`), 'Looking up the API resource');
  const found = (r.data?.apiResources || []).find((a) => a.identifier === REVIEW_API.identifier);
  if (found) {
    note('Already registered: reusing it, not changing it.');
    return found.id;
  }
  const made = admin.must(await admin.call('POST', '/api/server/v1/api-resources', {
    identifier: REVIEW_API.identifier,
    name: REVIEW_API.name,
    description: 'The review queue page of the Wayfinder sample.',
    requiresAuthorization: true,
    scopes: Object.values(PERMISSIONS),
  }), 'Registering the API resource');
  const id = made.data?.id || made.location.split('/').pop();
  state.reviewApi = { id, identifier: REVIEW_API.identifier, created: true };
  ctx.save();
  note(`Registered it with the permissions ${Object.values(PERMISSIONS).map((p) => p.name).join(' and ')}.`);
  return id;
}

async function authorizeReviewApi(appId, apiId) {
  const wanted = Object.values(PERMISSIONS).map((p) => p.name);
  const have = await admin.authorizedScopes(appId);
  if (wanted.every((p) => have.has(p))) return note('The admin sign-in application is already authorized for it.');
  if (!state.adminWeb?.created) return note('! Authorize the admin sign-in application for the review API resource in the Console (API Authorization tab).');
  admin.must(await admin.call('POST', `/api/server/v1/applications/${appId}/authorized-apis`, { id: apiId, policyIdentifier: 'RBAC', scopes: wanted }), 'Authorizing the API resource');
  note('Authorized the admin sign-in application for it, with role-based access control.');
}

async function ensureRole(key, appId) {
  const spec = ROLES[key];
  const r = admin.must(await admin.call('GET', `/scim2/v2/Roles?filter=${encodeURIComponent(`displayName eq ${spec.name}`)}`), 'Looking up a role');
  const found = (r.data?.Resources || []).find((role) => role.displayName === spec.name && role.audience?.value === appId);
  if (found) {
    note(`Role "${spec.name}" already exists: reusing it, not changing it.`);
    return found.id;
  }
  const made = admin.must(await admin.call('POST', '/scim2/v2/Roles', {
    schemas: ['urn:ietf:params:scim:schemas:extension:2.0:Role'],
    displayName: spec.name,
    audience: { type: 'application', value: appId },
    permissions: spec.permissions.map((value) => ({ value })),
  }), `Creating the role "${spec.name}"`);
  state.roles = { ...state.roles, [key]: { id: made.data.id, name: spec.name, created: true } };
  ctx.save();
  note(`Created the role "${spec.name}" (${spec.permissions.join(', ')}).`);
  return made.data.id;
}

async function assignRole(roleId, username) {
  const users = admin.must(await admin.call('GET', `/scim2/Users?filter=${encodeURIComponent(`userName eq ${username}`)}`), 'Looking up the user').data?.Resources || [];
  const matches = users.filter((u) => u.userName === username || u.userName?.endsWith(`/${username}`));
  if (matches.length !== 1) fail(`Found ${matches.length} users named "${username}". Create the user in the Console first.`);
  const userId = matches[0].id;
  const role = admin.must(await admin.call('GET', `/scim2/v2/Roles/${roleId}`), 'Reading a role').data;
  if ((role?.users || []).some((u) => u.value === userId)) return note(`"${username}" already has the role "${role.displayName}".`);
  admin.must(await admin.call('PATCH', `/scim2/v2/Roles/${roleId}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [{ op: 'add', path: 'users', value: [{ value: userId }] }],
  }), 'Assigning the role');
  note(`Assigned "${username}" the role "${role.displayName}".`);
}

async function ensureReviewQueue() {
  const adminWebId = await ensureWebApp({
    name: APP_NAMES.adminWeb,
    key: 'adminWeb',
    description: 'Sign-in for the review queue of the Wayfinder sample.',
    callbacks: [`${appBaseUrl}/admin/callback`],
    env: ['ADMIN_OIDC_CLIENT_ID', 'ADMIN_OIDC_CLIENT_SECRET'],
    // The review roles belong to this application, so a customer sign-in never carries review permissions.
    roleAudience: 'APPLICATION',
  });
  await authorizeReviewApi(adminWebId, await ensureReviewApi());
  step('Review roles');
  const administratorRole = await ensureRole('administrator', adminWebId);
  await ensureRole('viewer', adminWebId);
  // The setup user gets the role only when setup created it.
  if (requestedReviewer || state.roles?.administrator?.id === administratorRole) await assignRole(administratorRole, requestedReviewer || ctx.env.IS_ADMIN_USERNAME);
  else note(`! Nobody has a review role yet. Assign "${ROLES.administrator.name}" or "${ROLES.viewer.name}" in the Console, or run: npm run setup -- --admin-user=<username>`);

  const review = await ensureAccessApp(APP_NAMES.review, REVIEW_SCOPES, 'review');
  [credentials.REVIEW_CLIENT_ID, credentials.REVIEW_CLIENT_SECRET] = [review.clientId, review.clientSecret];
}

async function checkSelfSignUp() {
  step('Self-registration');
  const r = admin.must(await admin.call('GET', SELF_SIGN_UP), 'Reading the self-registration setting');
  const have = Object.fromEntries((r.data?.properties || []).map((p) => [p.name, p.value]));
  if (have['SelfRegistration.Enable'] === 'true') return note('Already enabled.');
  if (!ENABLE_SELF_SIGNUP) {
    note('! Self-registration is off, so visitors cannot create an account. It is an organization-wide setting.');
    note('  Turn it on in the Console (Login & Registration > Self Registration), or run: npm run setup -- --enable-self-signup');
    return;
  }
  // New accounts can sign in at once, without email confirmation.
  const wanted = { 'SelfRegistration.Enable': 'true', 'SelfRegistration.LockOnCreation': 'false', 'SelfRegistration.SendConfirmationOnCreation': 'false' };
  const changes = Object.entries(wanted).filter(([k, v]) => have[k] !== v);
  state.selfSignup = { previous: Object.fromEntries(changes.map(([k]) => [k, have[k]])) };
  ctx.save();
  admin.must(await admin.call('PATCH', SELF_SIGN_UP, { operation: 'UPDATE', properties: changes.map(([name, value]) => ({ name, value })) }), 'Enabling self-registration');
  note('Enabled. "npm run cleanup" restores the previous values.');
}

async function main() {
  // The rule applies to every profile in the organization, and the app turns matching on only for a local setup.
  if (FUZZY_MATCHING && !(isLocal(appBaseUrl) && isLocal(cddBaseUrl))) {
    fail('Fuzzy matching is only for a local test setup: APP_BASE_URL and CDD_BASE_URL must point to localhost. Nothing was changed.');
  }
  console.log(`Setting up against ${isBaseUrl} and ${cddBaseUrl}`);
  await ensureWebApp({
    name: APP_NAMES.web,
    key: 'web',
    description: 'Sign-in for the Wayfinder sample.',
    callbacks: [`${appBaseUrl}/callback`, `${appBaseUrl}/`],
    env: ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'],
  });
  const runtime = await ensureAccessApp(APP_NAMES.m2m, RUNTIME_SCOPES, 'm2m');
  [credentials.CDD_CLIENT_ID, credentials.CDD_CLIENT_SECRET] = [runtime.clientId, runtime.clientSecret];
  await withTemporaryApp(ctx, SETUP_SCOPES, async (cdd) => {
    await ensureAttributes(cdd);
    for (const spec of CONSENT_SPECS) await ensureCategory(cdd, spec);
    if (FUZZY_MATCHING) await ensureEmailRule(cdd);
  });
  if (FUZZY_MATCHING) await ensureReviewQueue();
  await checkSelfSignUp();

  step('Local configuration (backend/.env)');
  const result = mergeEnvFile(
    { APP_BASE_URL: appBaseUrl, IS_BASE_URL: isBaseUrl, CDD_BASE_URL: cddBaseUrl, ...credentials, ...(FUZZY_MATCHING && { FUZZY_MATCHING: 'true' }) },
    ['FUZZY_MATCHING'],
  );
  note(result.applied.length ? `Wrote ${result.applied.join(', ')}.` : 'Nothing to write: .env is already complete.');
  if (result.left.length) note(`Left unchanged (already set to a different value): ${result.left.join(', ')}`);
  console.log('\n✓ Done. Start the sample with: npm run dev');
}

main().catch((err) => fail(describeCddError(err)));
