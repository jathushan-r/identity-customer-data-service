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

// Removes only what setup recorded as its own, and only while it still matches the record. Users, profiles,
// CDD attributes and consent categories are left in place, because profiles may hold values for them.
import { CddError } from '../src/cdd.js';
import { REVIEW_API } from '../src/review.js';
import { APP_NAMES, CLEANUP_SCOPES, EMAIL_PROPERTY, SELF_SIGN_UP, blankCredentials, blankEnvValues, createContext, fail, note, step, withTemporaryApp } from './lib.js';

const ctx = createContext('cleanup');
const { admin, state } = ctx;

/** Deletes a resource that setup recorded, if it still is what setup made. Returns true when it is gone. */
async function removeRecorded(label, path, matches) {
  const found = await admin.call('GET', path);
  if (found.status === 404) {
    note(`${label}: already removed.`);
    return true;
  }
  if (found.status !== 200 || !matches(found.data)) {
    note(`! ${label}: no longer matches what setup created, left alone.`);
    return false;
  }
  const gone = await admin.call('DELETE', path);
  if (gone.status >= 300 && gone.status !== 404) {
    note(`! ${label}: could not be removed (${gone.status}).`);
    return false;
  }
  note(`${label}: removed.`);
  return true;
}

async function main() {
  // Roles first: they belong to the admin sign-in application.
  if (state.roles) {
    step('Review roles');
    for (const [key, recorded] of Object.entries(state.roles)) {
      if (await removeRecorded(`"${recorded.name}"`, `/scim2/v2/Roles/${recorded.id}`, (r) => r?.displayName === recorded.name)) delete state.roles[key];
    }
    if (!Object.keys(state.roles).length) delete state.roles;
    ctx.save();
  }

  step('Applications');
  const ENV_KEYS = {
    web: ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'],
    m2m: ['CDD_CLIENT_ID', 'CDD_CLIENT_SECRET'],
    adminWeb: ['ADMIN_OIDC_CLIENT_ID', 'ADMIN_OIDC_CLIENT_SECRET'],
    review: ['REVIEW_CLIENT_ID', 'REVIEW_CLIENT_SECRET'],
    setupApp: [],
  };
  for (const [key, [idKey, secretKey]] of Object.entries(ENV_KEYS)) {
    const recorded = state[key];
    if (!recorded?.created) {
      if (APP_NAMES[key] && (await admin.findApp(APP_NAMES[key]))) note(`"${APP_NAMES[key]}": not created by setup, left alone.`);
      continue;
    }
    const path = `/api/server/v1/applications/${recorded.id}`;
    const exists = (await admin.call('GET', path)).status === 200;
    const oidc = exists ? await admin.oidc(recorded.id) : null;
    if (!(await removeRecorded(`"${recorded.name}"`, path, (a) => a?.name === recorded.name))) continue;
    if (idKey) {
      // When the application was already deleted, the client ID that setup recorded identifies its credentials.
      const blanked = oidc
        ? blankEnvValues({ [idKey]: oidc.clientId, [secretKey]: oidc.clientSecret })
        : blankCredentials(idKey, secretKey, recorded.clientId);
      if (blanked.length) note(`Emptied ${blanked.join(', ')} in .env.`);
    }
    delete state[key];
    ctx.save();
  }
  if (blankEnvValues({ FUZZY_MATCHING: 'true' }).length) note('Emptied FUZZY_MATCHING in .env.');

  // After the applications, so none is still authorized for it.
  if (state.reviewApi?.created) {
    step('Review API resource');
    if (await removeRecorded(`"${REVIEW_API.name}"`, `/api/server/v1/api-resources/${state.reviewApi.id}`, (a) => a?.identifier === REVIEW_API.identifier)) {
      delete state.reviewApi;
      ctx.save();
    }
  }

  if (state.selfSignup?.previous) {
    step('Self-registration');
    const properties = Object.entries(state.selfSignup.previous).map(([name, value]) => ({ name, value: value ?? '' }));
    const r = await admin.call('PATCH', SELF_SIGN_UP, { operation: 'UPDATE', properties });
    if (r.status < 300) {
      note('Restored the values that setup changed.');
      delete state.selfSignup;
      ctx.save();
    } else {
      note(`! Could not restore the self-registration settings (${r.status}). Restore them in the Console.`);
    }
  }

  if (state.rule?.created) {
    step('Email matching rule');
    try {
      await withTemporaryApp(ctx, CLEANUP_SCOPES, async (cdd) => {
        const mine = (await cdd.listUnificationRules()).find((r) => r.rule_id === state.rule.id);
        if (!mine) note('Already removed.');
        else if (mine.rule_name !== state.rule.name || mine.property_name !== EMAIL_PROPERTY) return note('! The recorded rule no longer matches what setup created, left alone.');
        else {
          await cdd.deleteUnificationRule(mine.rule_id);
          note(`Removed "${mine.rule_name}".`);
        }
        delete state.rule;
        ctx.save();
      });
    } catch (err) {
      note(`! The rule could not be removed${err instanceof CddError ? ` (CDD returned ${err.status})` : `: ${err.message}`}. Remove it in the Console (Customer Data > Settings).`);
    }
  }

  if (state.schema || state.category || state.newsletterCategory) {
    step('Left in CDD (profiles may hold values for these)');
    for (const a of state.schema?.created || []) note(`attribute ${a.name}`);
    for (const c of [state.category, state.newsletterCategory].filter(Boolean)) note(`consent category "${c.name}"`);
    note('Remove them in the Console (Customer Data) if you no longer need them.');
  }
  console.log('\nRun "npm run setup" to set the sample up again.');
}

main().catch((err) => fail(err.message));
