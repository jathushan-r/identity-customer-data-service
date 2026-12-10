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

import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useSearchParams } from 'react-router';
import { ConsentBanner } from './components/ConsentBanner.jsx';
import { DevPanel } from './components/DevPanel.jsx';
import { Footer } from './components/Footer.jsx';
import { Header } from './components/Header.jsx';
import { DestinationPage } from './pages/DestinationPage.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { TripsPage } from './pages/TripsPage.jsx';
import { useCatalog, useSession } from './session.jsx';

function Welcome() {
  const { CABIN_LABELS } = useCatalog();
  const { me, setNotice } = useSession();
  const [params, setParams] = useSearchParams();
  const [dismissed, setDismissed] = useState(false);
  const arrived = params.has('signedin');

  useEffect(() => {
    if (params.get('error') === 'signin') {
      setNotice('Sign-in did not complete. Please try again.');
      setParams({}, { replace: true });
    }
  }, [params, setNotice, setParams]);

  if (!arrived || dismissed || !me?.signedIn) return null;
  const { saved } = me.trips;
  const cabin = me.carriedCabin === me.trips.cabin ? me.carriedCabin : null;
  let message;
  if (me.unify === 'pending') message = 'Bringing your trips over…';
  else if (me.unify === 'error') message = 'You are signed in. Your guest trips could not be brought over this time.';
  else if (me.carried.length || cabin) {
    const parts = [];
    if (me.carried.length) parts.push(`${me.carried.length} saved ${me.carried.length === 1 ? 'trip' : 'trips'}`);
    if (cabin) parts.push(`${parts.length ? 'your' : 'Your'} ${CABIN_LABELS[cabin]} preference`);
    message = `${parts.join(' and ')} ${parts.length > 1 || me.carried.length > 1 ? 'are' : 'is'} now on your account.`;
  } else message = saved.length ? 'Your trips are on your account.' : 'You are signed in.';
  return (
    <div className="welcome-banner" role="status">
      <span><strong>Welcome, {me.user.name}.</strong> {message}</span>
      <button className="text-button" type="button" onClick={() => setDismissed(true)}>Dismiss</button>
    </div>
  );
}

export default function App() {
  const { me, notice } = useSession();
  const [devOpen, setDevOpen] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '`' || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      setDevOpen((open) => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app-shell${devOpen ? ' app-shell--split' : ''}`}>
      <Header developerViewOpen={devOpen} onToggleDeveloperView={() => setDevOpen((open) => !open)} />
      <main>
        <Welcome />
        {me?.personalization === 'unavailable' && (
          <div className="setup-banner" role="status">Personalization is unavailable right now. You can keep browsing.</div>
        )}
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/destinations/:id" element={<DestinationPage />} />
          <Route path="/trips" element={<TripsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
      <ConsentBanner />
      {notice && <div className="toast" role="status">{notice}</div>}
      {devOpen && <DevPanel onClose={() => setDevOpen(false)} />}
    </div>
  );
}
