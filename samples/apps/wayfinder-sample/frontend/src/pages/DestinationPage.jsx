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

import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { priceFor, SaveButton } from '../components/DestinationCard.jsx';
import { useCatalog, useSession } from '../session.jsx';

export function DestinationPage() {
  const { CABINS, CABIN_LABELS, destinationById } = useCatalog();
  const { id } = useParams();
  const destination = destinationById(id);
  const { me, remembers, track } = useSession();
  const recorded = useRef(null);
  const [open, setOpen] = useState(false);

  // Record each destination view once: `track` changes after every update and would run this effect again.
  useEffect(() => {
    if (!destination || !remembers || recorded.current === id) return;
    recorded.current = id;
    track('view', id);
  }, [destination, remembers, id, track]);

  useEffect(() => setOpen(false), [id]);
  if (!destination) return <Navigate to="/" replace />;
  const cabin = me?.trips.cabin;
  const toggleItinerary = () => {
    if (!open) track('explore', id);
    setOpen(!open);
  };

  return (
    <section className={`content-band destination destination--${destination.tone}`}>
      <Link className="back-link" to="/"><ArrowLeft size={16} /> All destinations</Link>
      <div className="destination-head">
        <div>
          <p className="eyebrow">{destination.country}</p>
          <h1>{destination.name}</h1>
          <p className="lede">{destination.blurb}</p>
        </div>
        <SaveButton id={destination.id} name={destination.name} />
      </div>
      <div className="fare-table" role="group" aria-label="Fares">
        {CABINS.map((c) => (
          <button key={c} type="button" className={`fare${cabin === c ? ' fare--selected' : ''}`} aria-pressed={cabin === c} onClick={() => track('cabin', c)}>
            <span>{CABIN_LABELS[c]}</span>
            <strong>${priceFor(destination, c)}</strong>
          </button>
        ))}
      </div>
      <button type="button" className="secondary-button itinerary-toggle" aria-expanded={open} onClick={toggleItinerary}>
        {open ? 'Hide the sample itinerary' : 'See a sample 3-day itinerary'}
      </button>
      {open && (
        <ol className="itinerary">
          {destination.itinerary.map((line) => <li key={line}>{line}</li>)}
        </ol>
      )}
    </section>
  );
}
