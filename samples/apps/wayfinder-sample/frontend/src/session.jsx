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

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const SessionContext = createContext(null);
export const useCatalog = () => useContext(SessionContext).catalog;
export const useSession = () => useContext(SessionContext);

const POLL_MS = 1500;
const POLL_LIMIT_MS = 30_000;

export function SessionProvider({ children }) {
  const [catalog, setCatalog] = useState(null);
  const [me, setMe] = useState(null);
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setMe(await api.me());
      setVersion((v) => v + 1);
    } catch {
      setNotice('Wayfinder could not be reached. Is the server running?');
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api.catalog(), api.me()]).then(([data, session]) => {
      if (!active) return;
      setCatalog({ ...data, destinationById: (id) => data.DESTINATIONS.find((d) => d.id === id) });
      setMe(session);
    }).catch(() => active && setNotice('Wayfinder could not be reached. Reload to try again.'));
    return () => { active = false; };
  }, []);

  // CDD merges the guest profile in the background: check back until it has finished.
  useEffect(() => {
    if (me?.unify !== 'pending') return undefined;
    const started = Date.now();
    const timer = setInterval(() => (Date.now() - started > POLL_LIMIT_MS ? clearInterval(timer) : refresh()), POLL_MS);
    return () => clearInterval(timer);
  }, [me?.unify, refresh]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const apply = useCallback(async (call) => {
    try {
      setMe(await call());
      setVersion((v) => v + 1);
      return true;
    } catch (err) {
      setNotice(err.message);
      return false;
    }
  }, []);

  const remembers = me?.consent === true && me?.personalization === 'available';
  const value = useMemo(() => {
    return {
      catalog,
      me,
      notice,
      version,
      remembers,
      setNotice,
      refresh,
      answerConsent: (answer) => apply(() => api.consent(answer)),
      subscribe: (email) => apply(() => api.subscribe(email)),
      unsubscribe: () => apply(() => api.unsubscribe()),
      track(type, valueOf) {
        if (!remembers) {
          if (me?.consent === null) setNotice('Turn on personalization to remember this.');
          else if (me?.consent === false) setNotice('Personalization is off. Turn it on in Your trips.');
          return Promise.resolve(false);
        }
        return apply(() => api.activity(type, valueOf));
      },
      async signOut() {
        try {
          const { redirect } = await api.signOut();
          window.location.assign(redirect);
        } catch (err) {
          setNotice(err.message);
        }
      },
    };
  }, [catalog, me, notice, version, remembers, refresh, apply]);

  if (!catalog || !me) return <p role="status">{notice || 'Loading Wayfinder…'}</p>;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
