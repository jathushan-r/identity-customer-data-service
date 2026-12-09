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

import { Heart } from 'lucide-react';
import { Link } from 'react-router';
import { useCatalog, useSession } from '../session.jsx';

export const CABIN_FACTOR = { economy: 1, premium: 1.6, business: 2.8 };
export const priceFor = (destination, cabin) => Math.round((destination.from * CABIN_FACTOR[cabin || 'economy']) / 10) * 10;

export function SaveButton({ id, name }) {
  const { me, track } = useSession();
  const saved = me?.trips.saved.includes(id);
  return (
    <button
      className={`heart-button${saved ? ' heart-button--on' : ''}`}
      type="button"
      aria-pressed={saved}
      aria-label={saved ? `Remove ${name} from your trips` : `Save ${name} to your trips`}
      onClick={() => track(saved ? 'unsave' : 'save', id)}
    >
      <Heart size={18} fill={saved ? 'currentColor' : 'none'} />
    </button>
  );
}

export function DestinationCard({ destination, tag }) {
  const { CABIN_LABELS } = useCatalog();
  const { me } = useSession();
  const cabin = me?.trips.cabin;
  return (
    <article className={`deal-card deal-card--${destination.tone}`}>
      <div className="card-top">
        <p>{destination.country}</p>
        <SaveButton id={destination.id} name={destination.name} />
      </div>
      <h3>{destination.name}</h3>
      <span>{destination.blurb}</span>
      <strong>From ${priceFor(destination, cabin)}</strong>
      <div className="card-foot">
        <Link className="link-button" to={`/destinations/${destination.id}`}>View destination</Link>
        {tag && <em className="tag">{tag}</em>}
      </div>
      {cabin && <small className="card-note">{CABIN_LABELS[cabin]} fares</small>}
    </article>
  );
}
