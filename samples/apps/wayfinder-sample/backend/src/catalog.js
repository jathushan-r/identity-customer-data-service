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

export const CABINS = ['economy', 'premium', 'business'];
export const CABIN_LABELS = { economy: 'Economy', premium: 'Premium economy', business: 'Business' };

export const DESTINATIONS = [
  { id: 'lisbon', name: 'Lisbon', country: 'Portugal', tone: 'mint', from: 420, blurb: 'Tiled hillsides, trams and long lunches by the river.', itinerary: ['Day 1: Alfama on foot and the 28 tram', 'Day 2: Belém, pastries and the river', 'Day 3: Sintra by train'] },
  { id: 'kyoto', name: 'Kyoto', country: 'Japan', tone: 'coral', from: 910, blurb: 'Temples, tea houses and quiet lanes in every season.', itinerary: ['Day 1: Fushimi Inari at dawn', 'Day 2: Arashiyama bamboo and a tea house', 'Day 3: Gion and Nishiki Market'] },
  { id: 'oslo', name: 'Oslo', country: 'Norway', tone: 'gold', from: 380, blurb: 'Fjord swims, saunas and a waterfront full of galleries.', itinerary: ['Day 1: Opera House roof and the waterfront', 'Day 2: Fjord swim and a sauna', 'Day 3: Munch and the Vigeland sculptures'] },
  { id: 'marrakesh', name: 'Marrakesh', country: 'Morocco', tone: 'coral', from: 340, blurb: 'Markets, courtyards and rooftop sunsets.', itinerary: ['Day 1: Medina souks and Jemaa el-Fnaa', 'Day 2: Majorelle Garden and a hammam', 'Day 3: Atlas Mountains day trip'] },
  { id: 'vancouver', name: 'Vancouver', country: 'Canada', tone: 'mint', from: 560, blurb: 'Mountains, sea walls and some of the best ramen around.', itinerary: ['Day 1: Seawall by bike around Stanley Park', 'Day 2: Granville Island and ramen', 'Day 3: Grouse Mountain'] },
  { id: 'cape-town', name: 'Cape Town', country: 'South Africa', tone: 'gold', from: 780, blurb: 'Table Mountain trails and winelands within an hour.', itinerary: ['Day 1: Table Mountain trails', 'Day 2: Cape Point and penguins', 'Day 3: Stellenbosch winelands'] },
  { id: 'reykjavik', name: 'Reykjavik', country: 'Iceland', tone: 'mint', from: 450, blurb: 'Hot springs, black-sand beaches and northern lights.', itinerary: ['Day 1: Golden Circle', 'Day 2: Blue Lagoon and black-sand beaches', 'Day 3: Northern lights chase'] },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentina', tone: 'coral', from: 830, blurb: 'Late dinners, tango halls and leafy boulevards.', itinerary: ['Day 1: Recoleta and San Telmo', 'Day 2: Tango hall in the evening', 'Day 3: Tigre delta by boat'] },
];

export const DESTINATION_IDS = DESTINATIONS.map((d) => d.id);
