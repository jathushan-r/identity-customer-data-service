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

import { Compass, Search } from 'lucide-react';
import { useState } from 'react';
import { DestinationCard } from '../components/DestinationCard.jsx';
import { Newsletter } from '../components/Newsletter.jsx';
import { useCatalog, useSession } from '../session.jsx';

const STEPS = [
  ['Browse as a guest', 'View and save destinations and pick how you like to fly. Nothing is kept unless you agree.'],
  ['Create an account', 'Sign in or register whenever you are ready. There is no need to start over.'],
  ['Pick up where you left off', 'Your saved trips and preferences move to your account.'],
];

function Recommended({ picks }) {
  const { destinationById } = useCatalog();
  const items = picks.map((p) => ({ ...p, destination: destinationById(p.id) })).filter((p) => p.destination);
  if (!items.length) return null;
  return (
    <section className="content-band content-band--tint">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Recommended for you</p>
          <h2>Picked from what you have looked at</h2>
        </div>
      </div>
      <div className="deal-grid">
        {items.map((p) => <DestinationCard key={p.id} destination={p.destination} tag={p.because ? p.reason : undefined} />)}
      </div>
    </section>
  );
}

export function HomePage() {
  const { CABINS, CABIN_LABELS, DESTINATIONS } = useCatalog();
  const { me, track } = useSession();
  const [query, setQuery] = useState('');
  const shown = DESTINATIONS.filter((d) => `${d.name} ${d.country}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cabin = me?.trips.cabin;

  return (
    <>
      <section className="hero hero--greeting">
        <div className="hero-copy">
          <p className="eyebrow">Wayfinder</p>
          <h1>Plan the trip. We keep the plan.</h1>
          <p>
            Save destinations and tell us how you like to fly. Create an account when you are ready and everything you
            chose as a guest comes with you.
          </p>
          <div className="cabin-picker" role="group" aria-label="How do you like to fly?">
            <span>How do you like to fly?</span>
            {CABINS.map((c) => (
              <button key={c} type="button" className={`pill${cabin === c ? ' pill--selected' : ''}`} aria-pressed={cabin === c} onClick={() => track('cabin', c)}>
                {CABIN_LABELS[c]}
              </button>
            ))}
          </div>
          <p className="sample-links"><a href="#newsletter">Get trip ideas by email</a></p>
        </div>
      </section>

      {me?.consent === true && me.trips.viewed.length + me.trips.saved.length + me.trips.explored.length > 0 && <Recommended picks={me.recommendations} />}

      <section className="content-band">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Explore</p>
            <h2>Where to next?</h2>
          </div>
          <label className="search-field">
            <Search size={18} />
            <input type="search" placeholder="Search destinations" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search destinations" />
          </label>
        </div>
        {shown.length ? (
          <div className="deal-grid">{shown.map((d) => <DestinationCard key={d.id} destination={d} />)}</div>
        ) : (
          <p className="empty-note">No destinations match "{query}".</p>
        )}
      </section>

      <Newsletter />

      <section className="content-band how-it-works" aria-label="How it works">
        <div className="section-heading">
          <div>
            <p className="eyebrow"><Compass size={14} /> How it works</p>
            <h2>Your trips follow you</h2>
          </div>
        </div>
        <ol className="steps">
          {STEPS.map(([title, text], i) => (
            <li key={title}>
              <span className="step-number">{i + 1}</span>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
