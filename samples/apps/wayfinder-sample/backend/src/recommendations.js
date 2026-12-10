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

const PRIORITY = ['saved', 'explored', 'viewed'];
const BECAUSE = { saved: 'Because you saved', explored: 'Because you explored', viewed: 'Because you looked at' };
const EDITORIAL = ['lisbon', 'kyoto', 'oslo'];

const asSet = (v) => new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/**
 * Unsaved destinations of the same tone as those the visitor saved, explored or viewed, in that order of priority,
 * topped up with editorial picks.
 */
export function recommend(traits = {}, limit = 3) {
  const lists = { saved: asSet(traits[TRAITS.saved]), explored: asSet(traits[TRAITS.explored]), viewed: asSet(traits[TRAITS.viewed]) };
  const strongest = (id) => PRIORITY.find((kind) => lists[kind].has(id));
  const rank = (d) => PRIORITY.indexOf(strongest(d.id));
  const signals = DESTINATIONS.filter((d) => strongest(d.id)).sort((a, b) => rank(a) - rank(b));

  const picks = [];
  for (const signal of signals) {
    const unseenFirst = DESTINATIONS
      .filter((d) => d.tone === signal.tone && d.id !== signal.id && !lists.saved.has(d.id) && !picks.some((p) => p.id === d.id))
      .sort((a, b) => Number(Boolean(strongest(a.id))) - Number(Boolean(strongest(b.id))));
    for (const d of unseenFirst) picks.push({ id: d.id, reason: `${BECAUSE[strongest(signal.id)]} ${signal.name}`, because: signal.id });
  }
  const taken = new Set([...picks.map((p) => p.id), ...lists.saved]);
  const editorial = EDITORIAL.filter((id) => !taken.has(id)).map((id) => ({ id, reason: 'A Wayfinder favourite', because: null }));
  return [...picks, ...editorial].slice(0, limit);
}
