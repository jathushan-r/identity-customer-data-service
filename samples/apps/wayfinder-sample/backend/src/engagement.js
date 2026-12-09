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

import { DESTINATIONS } from './catalog.js';
import { TRAITS } from './cdd.js';

// Each destination scores once per kind of interaction. The score is derived from traits that CDD merges by union,
// so it stays correct after profiles are unified. The stored engagement_score is a copy for other CDD consumers.
export const POINTS = { viewed: 1, explored: 2, saved: 3 };

const EDITORIAL = ['lisbon', 'kyoto', 'oslo'];
const BECAUSE = { saved: 'Because you saved', explored: 'Because you explored', viewed: 'Because you looked at' };

const asSet = (v) => new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

export function computeEngagement(traits = {}) {
  const viewed = asSet(traits[TRAITS.viewed]);
  const explored = asSet(traits[TRAITS.explored]);
  const saved = asSet(traits[TRAITS.saved]);
  const items = DESTINATIONS.map((d) => {
    const flags = { viewed: viewed.has(d.id), explored: explored.has(d.id), saved: saved.has(d.id) };
    const points = Object.entries(flags).reduce((sum, [kind, on]) => sum + (on ? POINTS[kind] : 0), 0);
    return { id: d.id, ...flags, points };
  });
  return { score: items.reduce((sum, i) => sum + i.points, 0), items };
}

const strongest = (item) => (item.saved ? 'saved' : item.explored ? 'explored' : 'viewed');

/** Unsaved destinations ranked by interest in destinations of the same tone, topped up with editorial picks. */
export function recommend(traits = {}, { personalized = true, limit = 3 } = {}) {
  const editorial = (exclude = new Set()) => EDITORIAL.filter((id) => !exclude.has(id)).map((id) => ({ id, reason: 'A Wayfinder favourite', because: null }));
  if (!personalized) return editorial().slice(0, limit);
  const { items } = computeEngagement(traits);
  const interest = items.filter((i) => i.points > 0);
  if (!interest.length) return editorial().slice(0, limit);

  const toneOf = new Map(DESTINATIONS.map((d) => [d.id, d.tone]));
  const nameOf = new Map(DESTINATIONS.map((d) => [d.id, d.name]));
  const order = new Map(DESTINATIONS.map((d, i) => [d.id, i]));
  const ranked = items
    .filter((c) => !c.saved)
    .map((c) => {
      const related = interest.filter((i) => i.id !== c.id && toneOf.get(i.id) === toneOf.get(c.id));
      const affinity = related.reduce((sum, i) => sum + i.points, 0);
      const top = [...related].sort((a, b) => b.points - a.points || order.get(a.id) - order.get(b.id))[0];
      return { id: c.id, affinity, seen: c.points > 0, top };
    })
    .filter((c) => c.affinity > 0)
    .sort((a, b) => b.affinity - a.affinity || Number(a.seen) - Number(b.seen) || order.get(a.id) - order.get(b.id));

  const picks = ranked.slice(0, limit).map((c) => ({ id: c.id, reason: `${BECAUSE[strongest(c.top)]} ${nameOf.get(c.top.id)}`, because: c.top.id }));
  if (picks.length < limit) {
    const taken = new Set([...picks.map((p) => p.id), ...items.filter((i) => i.saved).map((i) => i.id)]);
    picks.push(...editorial(taken).slice(0, limit - picks.length));
  }
  return picks;
}
