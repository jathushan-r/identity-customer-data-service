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

import { Link } from 'react-router';
import { DestinationCard } from '../components/DestinationCard.jsx';
import { useCatalog, useSession } from '../session.jsx';

export function TripsPage() {
  const { CABIN_LABELS, destinationById } = useCatalog();
  const { me, answerConsent } = useSession();
  if (!me) return null;
  const { saved, cabin } = me.trips;
  const carried = new Set(me.carried);
  const trips = saved.map(destinationById).filter(Boolean);

  return (
    <section className="content-band">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Your trips</p>
          <h1 className="page-title">{me.signedIn ? `${me.user.name}'s trips` : 'Your trips'}</h1>
        </div>
        <div className="personalization">
          <span className={`state-dot state-dot--${me.consent === true ? 'on' : 'off'}`} />
          <span>Personalization {me.consent === true ? 'on' : 'off'}</span>
          <button className="secondary-button" type="button" onClick={() => answerConsent(me.consent !== true)}>
            {me.consent === true ? 'Turn off' : 'Turn on'}
          </button>
        </div>
      </div>

      {me.consent === true && cabin && <p className="lede">Preferred cabin: <strong>{CABIN_LABELS[cabin]}</strong></p>}

      {me.consent !== true && (
        <p className="empty-note">
          {me.consent === false
            ? 'Personalization is off, so nothing is remembered or shown here. Turning it off does not delete what was saved earlier.'
            : 'Turn on personalization to keep your saved trips and preferences.'}
        </p>
      )}

      {me.consent === true && trips.length === 0 && <p className="empty-note">Nothing saved yet. Tap the heart on a destination to keep it here.</p>}

      {trips.length > 0 && (
        <div className="deal-grid">
          {trips.map((d) => <DestinationCard key={d.id} destination={d} tag={carried.has(d.id) ? 'Saved as guest' : undefined} />)}
        </div>
      )}

      {!me.signedIn && me.consent === true && (
        <aside className="signup-prompt">
          <div>
            <strong>Create an account to keep these trips</strong>
            <p>Sign in or register and everything you saved as a guest moves to your account.</p>
          </div>
          <a className="primary-small" href="/login">Sign in or create an account</a>
        </aside>
      )}
      {!me.signedIn && <p className="back-note"><Link to="/">Keep exploring</Link></p>}
    </section>
  );
}
