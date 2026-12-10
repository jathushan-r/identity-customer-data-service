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

import { CABINS, DESTINATION_IDS } from './catalog.js';
import { AppError, CddError, TRAITS, withLock } from './cdd.js';
import { traceFor } from './devtools.js';
import { recommend } from './recommendations.js';

const asList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const addOnce = (list, value) => (list.includes(value) ? list : [...list, value]);
const PROFILE_NOT_FOUND = 'CDS-11001';
const USER_NOT_FOUND = 'CDS-11019';

const ACTIONS = {
  view: 'Record destination view',
  explore: 'Record itinerary opened',
  save: 'Save destination',
  unsave: 'Remove saved destination',
  cabin: 'Set preferred cabin',
};

/** Returns the trait changes for one activity. Each destination is kept once. */
function applyActivity(current, { type, value }) {
  if (type === 'cabin') {
    if (!CABINS.includes(value)) throw new AppError(400, 'Unknown cabin');
    return { [TRAITS.cabin]: value };
  }
  if (!ACTIONS[type]) throw new AppError(400, 'Unknown activity');
  if (!DESTINATION_IDS.includes(value)) throw new AppError(400, 'Unknown destination');
  const saved = asList(current[TRAITS.saved]);
  if (type === 'view') return { [TRAITS.viewed]: addOnce(asList(current[TRAITS.viewed]), value) };
  if (type === 'explore') return { [TRAITS.explored]: addOnce(asList(current[TRAITS.explored]), value) };
  if (type === 'save') return { [TRAITS.saved]: addOnce(saved, value) };
  return { [TRAITS.saved]: saved.filter((v) => v !== value) };
}

const onlyChanges = (current, patch) => Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(current[k])));

export function createProfileService({ cdd, getCategoryId, onAccountReady }) {
  const logFor = (session) => traceFor(session).call;
  const activeId = (session) => session.permanentId || session.guest?.profileId || null;
  const lockKey = (session) => `profile:${session.user?.sub || session.guest?.profileId}`;

  function wrap(session, err) {
    if (err instanceof AppError) return err;
    if (err instanceof CddError) {
      traceFor(session).note(`CDD error ${err.status}${err.code ? ` ${err.code}` : ''}`);
      return new AppError(503, 'Personalization is unavailable right now');
    }
    return err;
  }

  async function readProfile(session, id, action, log = logFor(session)) {
    const profile = await cdd.getProfile(log, id, await getCategoryId(), action);
    // A guest profile never gets an email address here, so it should not merge before sign-in.
    // If it did, stop using it: reading or writing through it would reach the other profile.
    if (!session.user && profile.merged_to) {
      session.guest = null;
      session.consent = null;
      traceFor(session).note('The guest profile was merged into another profile, so it is no longer used');
      throw new CddError(404, 'MERGED', 'The profile is no longer used');
    }
    return profile;
  }

  async function newGuest(session) {
    const guest = await cdd.createGuestProfile(logFor(session));
    session.guest = { profileId: guest.profile_id };
    return guest.profile_id;
  }

  /** Linking a new profile to a user who has none makes it the profile of that user. */
  function newAccountProfile(session) {
    return withLock(lockKey(session), async () => {
      const [existing] = await cdd.findByUser(null, session.user.sub);
      if (existing) return existing.profile_id;
      const log = logFor(session);
      // Kept until linked, so a retry links the same profile instead of creating another.
      session.accountProfileId ??= (await cdd.createGuestProfile(log, 'Create the account profile')).profile_id;
      try {
        await cdd.link(log, session.accountProfileId, session.user.sub, 'Link the account profile to the user');
      } catch (err) {
        if (err instanceof CddError && err.code === PROFILE_NOT_FOUND) delete session.accountProfileId;
        throw err;
      }
      const id = session.accountProfileId;
      delete session.accountProfileId;
      return id;
    });
  }

  const service = {
    activeId,
    withProfileLock: (session, fn) => withLock(lockKey(session), fn),

    async readProfile(session) {
      const id = activeId(session);
      return id ? readProfile(session, id, 'Read profile', null) : null;
    },

    async ensureGuestProfile(session) {
      return activeId(session) || (session.user ? null : newGuest(session));
    },

    async setConsent(session, answer) {
      try {
        let target = activeId(session);
        // Declining before a profile exists leaves no record in CDD.
        if (!target && answer === true && !session.user) target = await newGuest(session);
        if (target) await cdd.setConsent(logFor(session), target, await getCategoryId(), answer);
        session.consent = answer;
      } catch (err) {
        throw wrap(session, err);
      }
    },

    async track(session, activity) {
      // CDD filters reads by consent but accepts writes without it, so the app checks consent before writing.
      if (session.consent !== true) throw new AppError(403, 'Personalization is off');
      const id = activeId(session);
      if (!id) throw new AppError(409, 'No profile yet');
      try {
        await withLock(lockKey(session), async () => {
          const { traits = {} } = await readProfile(session, id, 'Read current preferences');
          const patch = onlyChanges(traits, applyActivity(traits, activity));
          if (Object.keys(patch).length) {
            await cdd.updateProfile(logFor(session), id, { traits: patch }, await getCategoryId(), ACTIONS[activity.type]);
          }
        });
      } catch (err) {
        throw wrap(session, err);
      }
    },

    /** Runs after sign-in: links the guest profile to the user. CDD then merges it in the background. */
    async startUnify(session) {
      const log = logFor(session);
      const trace = traceFor(session);
      session.unify = 'pending';
      const { guest } = session;
      if (!guest) return;
      if (session.consent !== true) {
        trace.note('Personalization is off, so the guest profile was not linked');
        session.guest = null;
        return;
      }
      try {
        const before = await cdd.getProfile(log, guest.profileId, await getCategoryId(), 'Read guest profile before linking');
        // A profile linked to another account holds that account's data, so none of it is carried over.
        if (before.user_id && before.user_id !== session.user.sub) throw new CddError(409, 'OTHER_USER');
        session.carried = asList(before.traits?.[TRAITS.saved]);
        session.carriedCabin = before.traits?.[TRAITS.cabin] || null;
        session.linkedGuests = [...(session.linkedGuests || []), guest.profileId];
        await cdd.link(log, guest.profileId, session.user.sub);
      } catch (err) {
        if (err instanceof CddError && err.code === USER_NOT_FOUND) {
          trace.note('CDD could not find this user. Check that CDD and the app use the same Identity Server');
          session.unify = 'error';
        } else if (err instanceof CddError && (err.code === PROFILE_NOT_FOUND || err.status === 409)) {
          trace.note(err.status === 409 ? 'The guest profile belongs to another user: starting without it' : 'The guest profile no longer exists');
          session.guest = null;
        } else {
          trace.note('Linking did not complete');
          session.unify = 'error';
        }
      }
    },

    /** Called on each /api/me request while unification is pending. Completes it once the guest profile has merged. */
    async resolveUnify(session) {
      if (session.unify !== 'pending' || !session.user) return;
      try {
        if (!session.permanentId) {
          const found = await cdd.findByUser(null, session.user.sub);
          if (!found.length && !session.guest) {
            session.permanentId = await newAccountProfile(session).catch((err) => {
              // CDD rejected the request, so retrying will not help. Otherwise the next request tries again, and
              // a profile deleted before it was linked is replaced.
              if (err instanceof CddError && err.status >= 400 && err.status < 500 && err.code !== PROFILE_NOT_FOUND) session.unify = 'error';
              throw err;
            });
          } else {
            // Until CDD merges the linked guest profile, both profiles carry the user ID.
            if (found.length !== 1) return;
            session.permanentId = found[0].profile_id;
          }
        }
        const { guest } = session;
        if (guest && guest.profileId !== session.permanentId) {
          const profile = await cdd.getProfile(null, guest.profileId, await getCategoryId());
          if (profile.merged_to?.profile_id !== session.permanentId) return;
          traceFor(session).note('Guest profile merged into the profile of the user');
        }
        await service.adoptConsent(session);
        session.guest = null;
        session.unify = 'done';
      } catch (err) {
        // Not rethrown: while unification is pending, the next request tries again.
        wrap(session, err);
      }
    },

    /** Consent does not move when profiles merge, so record it on the account. */
    async adoptConsent(session) {
      const log = logFor(session);
      const categoryId = await getCategoryId();
      if (session.consent === true || session.consent === false) {
        await cdd.setConsent(log, session.permanentId, categoryId, session.consent, 'Record consent on the account');
      } else {
        const records = await cdd.getConsents(log, session.permanentId);
        session.consent = records.find((r) => r.category_identifier === categoryId)?.is_consented ?? null;
      }
      await onAccountReady?.(session);
    },

    /** What the pages need. The profile is read only when the visitor has agreed to personalization. */
    async view(session) {
      const out = {
        signedIn: Boolean(session.user),
        user: session.user ? { name: session.user.name } : null,
        consent: session.consent ?? null,
        unify: session.user ? session.unify || 'done' : 'none',
        personalization: 'available',
        trips: { saved: [], viewed: [], explored: [], cabin: null },
        recommendations: recommend(),
        newsletter: { subscribed: session.newsletter?.subscribed === true },
        carried: session.carried || [],
        carriedCabin: session.carriedCabin || null,
      };
      const id = activeId(session);
      if (!id || session.consent !== true) return out;
      try {
        const { traits = {} } = await readProfile(session, id, 'Read preferences', null);
        out.trips = { saved: asList(traits[TRAITS.saved]), viewed: asList(traits[TRAITS.viewed]), explored: asList(traits[TRAITS.explored]), cabin: traits[TRAITS.cabin] || null };
        out.recommendations = recommend(traits);
      } catch (err) {
        if (err instanceof CddError && err.status === 404) {
          session.guest = null;
          session.consent = null;
          out.consent = null;
        } else {
          out.personalization = 'unavailable';
        }
      }
      return out;
    },
  };
  return service;
}
