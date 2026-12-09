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
import { computeEngagement, recommend } from './engagement.js';
import { traceFor } from './devtools.js';

const asList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const addOnce = (list, value) => (list.includes(value) ? list : [...list, value]);

const ACTIONS = {
  view: 'Record destination view',
  explore: 'Record itinerary opened',
  save: 'Save destination',
  unsave: 'Remove saved destination',
  cabin: 'Set preferred cabin',
};

/** Returns the trait changes for one activity. Each destination is kept once, so the score counts unique interactions. */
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

/** The engagement score to store after `patch`, or nothing when the stored copy is already right. */
function scorePatch(traits, patch) {
  const derived = computeEngagement({ ...traits, ...patch }).score;
  const stored = Number.isInteger(traits[TRAITS.score]) ? traits[TRAITS.score] : 0;
  return stored === derived ? {} : { [TRAITS.score]: derived };
}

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
      if (session.consent !== true) throw new AppError(403, 'Personalization is off');
      const id = activeId(session);
      if (!id) throw new AppError(409, 'No profile yet');
      try {
        await withLock(lockKey(session), async () => {
          const { traits = {} } = await readProfile(session, id, 'Read current preferences');
          const patch = onlyChanges(traits, applyActivity(traits, activity));
          Object.assign(patch, scorePatch(traits, patch));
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
        if (before.user_id && before.user_id !== session.user.sub) throw new CddError(409, 'OTHER_USER');
        session.carried = asList(before.traits?.[TRAITS.saved]);
        session.linkedGuests = [...(session.linkedGuests || []), guest.profileId];
        await cdd.link(log, guest.profileId, session.user.sub);
      } catch (err) {
        if (err instanceof CddError && (err.status === 404 || err.status === 409)) {
          trace.note(err.status === 409 ? 'The guest profile belongs to another user: starting without it' : 'The guest profile no longer exists');
          session.guest = null;
        } else {
          trace.note('Linking did not complete');
          session.unify = 'error';
        }
      }
    },

    /** Called on every page load until the guest profile has merged into the profile of the user. */
    async resolveUnify(session) {
      if (session.unify !== 'pending' || !session.user) return;
      try {
        if (!session.permanentId) {
          const found = await cdd.findByUser(null, session.user.sub);
          if (found.length !== 1) return;
          session.permanentId = found[0].profile_id;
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
        await service.refreshScore(session);
      } catch (err) {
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

    async refreshScore(session) {
      if (session.consent !== true) return;
      await withLock(lockKey(session), async () => {
        const id = activeId(session);
        const { traits = {} } = await readProfile(session, id, 'Read merged preferences', null);
        const patch = scorePatch(traits, {});
        if (Object.keys(patch).length) await cdd.updateProfile(logFor(session), id, { traits: patch }, await getCategoryId(), 'Refresh engagement score');
      });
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
        recommendations: recommend({}, { personalized: false }),
        newsletter: { subscribed: session.newsletter?.subscribed === true },
        carried: session.carried || [],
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
