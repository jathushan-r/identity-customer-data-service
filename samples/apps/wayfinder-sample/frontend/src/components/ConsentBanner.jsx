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

import { useState } from 'react';
import { useSession } from '../session.jsx';

/** Asks once whether Wayfinder may remember trips and preferences. Nothing is stored before the answer is yes. */
export function ConsentBanner() {
  const { me, answerConsent } = useSession();
  const [busy, setBusy] = useState(false);
  if (!me || me.consent !== null || me.unify === 'pending' || me.personalization === 'unavailable') return null;
  const answer = async (value) => {
    setBusy(true);
    await answerConsent(value);
    setBusy(false);
  };
  return (
    <section className="consent-banner" aria-label="Personalization">
      <div>
        <strong>Remember your trips and preferences?</strong>
        <p>
          Wayfinder can keep the destinations you view and save, and your preferred cabin, so they are still here when you
          come back or create an account.
        </p>
      </div>
      <div className="consent-actions">
        <button className="text-button" type="button" disabled={busy} onClick={() => answer(false)}>No thanks</button>
        <button className="primary-small" type="button" disabled={busy} onClick={() => answer(true)}>Yes, remember</button>
      </div>
    </section>
  );
}
