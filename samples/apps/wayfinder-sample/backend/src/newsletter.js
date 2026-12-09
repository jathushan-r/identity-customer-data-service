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

import { AppError, TRAITS } from './cdd.js';
import { traceFor } from './devtools.js';

const MAX_SUBMISSIONS_PER_SESSION = 5;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

function parseEmail(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  if (!email || email.length > 254 || !EMAIL.test(email)) throw new AppError(400, 'Enter a valid email address');
  return email;
}

function countSubmission(session) {
  session.newsletterSubmissions = (session.newsletterSubmissions || 0) + 1;
  if (session.newsletterSubmissions > MAX_SUBMISSIONS_PER_SESSION) throw new AppError(429, 'Too many attempts. Try again later');
}

/** The newsletter has its own consent category, so it works whatever the personalization choice is. */
export function createNewsletterService({ cdd, cfg, profiles, getCategoryId }) {
  const logFor = (session) => traceFor(session).call;
  function wrap(session, err, message = 'The newsletter is unavailable right now') {
    if (err instanceof AppError) return err;
    traceFor(session).note(`CDD error ${err.status || ''}${err.code ? ` ${err.code}` : ''}`.trim());
    return new AppError(503, message);
  }

  return {
    /** A guest types an address; a signed-in visitor uses the address of the account. */
    async subscribe(session, typed) {
      let email;
      if (session.user) {
        if (!session.user.email) throw new AppError(409, 'Your account has no email address');
        email = session.user.email;
      } else {
        email = parseEmail(typed);
      }
      countSubmission(session);
      try {
        const categoryId = await getCategoryId();
        await profiles.withProfileLock(session, async () => {
          if (session.user && !session.permanentId) throw new AppError(409, 'Your account is still being set up. Try again in a moment');
          const log = logFor(session);
          const id = await profiles.ensureGuestProfile(session);
          await cdd.setConsent(log, id, categoryId, true, 'Record newsletter consent');
          await cdd.updateProfile(log, id, { traits: { [TRAITS.email]: email } }, categoryId, 'Save newsletter subscription');
          session.newsletter = { subscribed: true, ...(session.user ? {} : { email }) };
        });
      } catch (err) {
        throw wrap(session, err);
      }
    },

    async unsubscribe(session) {
      try {
        const categoryId = await getCategoryId();
        await profiles.withProfileLock(session, async () => {
          const id = profiles.activeId(session);
          if (id) await cdd.setConsent(logFor(session), id, categoryId, false, 'Withdraw newsletter consent');
          session.newsletter = { subscribed: false };
        });
      } catch (err) {
        throw wrap(session, err);
      }
    },

    /**
     * Sends a typed address to CDD's identity resolution. Nobody has verified the address, and a profile holding it
     * may merge into someone else's account. So it goes to a separate profile that this session never reads or
     * writes again, and the trace withholds its identifier and contents.
     */
    async submitForMatching(session, typed) {
      if (!cfg.emailMatching || session.user) throw new AppError(403, 'Email matching is available to guests when the app and CDD run on localhost');
      const email = parseEmail(typed);
      countSubmission(session);
      session.submittedEmails ??= [];
      if (session.submittedEmails.includes(email.toLowerCase())) return;
      const trace = traceFor(session);
      const log = (entry) => trace.call({ ...entry, path: entry.path.replace(/\/profiles\/[^/?]+/, '/profiles/…'), request: '[withheld]', response: '[withheld]' });
      try {
        const categoryId = await getCategoryId();
        const { profile_id: id } = await cdd.createGuestProfile(log, 'Create a profile for email matching');
        await cdd.setConsent(log, id, categoryId, true, 'Record newsletter consent for matching');
        await cdd.updateProfile(log, id, { identity_attributes: { emailaddress: email }, traits: { [TRAITS.email]: email } }, categoryId, 'Submit the email for matching');
        session.submittedEmails.push(email.toLowerCase());
        trace.note('Email submitted for matching. Results appear in the review queue or the Console');
      } catch (err) {
        throw wrap(session, err, 'Email matching is unavailable right now');
      }
    },

    /** Consent does not move when profiles merge, so record the newsletter choice on the account. */
    async adopt(session) {
      const log = logFor(session);
      const categoryId = await getCategoryId();
      const state = session.newsletter;
      if (state?.subscribed === true) {
        await cdd.setConsent(log, session.permanentId, categoryId, true, 'Record newsletter consent on the account');
        const email = state.email || session.user?.email;
        if (email) await cdd.updateProfile(log, session.permanentId, { traits: { [TRAITS.email]: email } }, categoryId, 'Save newsletter subscription');
        session.newsletter = { subscribed: true };
      } else if (state?.subscribed === false) {
        await cdd.setConsent(log, session.permanentId, categoryId, false, 'Withdraw newsletter consent on the account');
      } else {
        const records = await cdd.getConsents(log, session.permanentId);
        session.newsletter = { subscribed: records.some((r) => r.category_identifier === categoryId && r.is_consented) };
      }
    },
  };
}
