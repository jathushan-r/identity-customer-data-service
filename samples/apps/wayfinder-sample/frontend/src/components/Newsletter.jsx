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

import { Mail } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '../session.jsx';

export function Newsletter() {
  const { me, subscribe, unsubscribe } = useSession();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const { subscribed } = me.newsletter;

  const run = async (call) => {
    setBusy(true);
    const ok = await call();
    setBusy(false);
    return ok;
  };
  const submit = async (event) => {
    event.preventDefault();
    if (await run(() => subscribe(me.signedIn ? undefined : email))) setEmail('');
  };

  return (
    <section id="newsletter" className="content-band newsletter" aria-label="Newsletter">
      <div className="section-heading">
        <div>
          <p className="eyebrow"><Mail size={14} /> Newsletter</p>
          <h2>Trip ideas, once a week</h2>
        </div>
      </div>
      {subscribed ? (
        <p className="newsletter-done">
          You are subscribed. Thank you!{' '}
          <button className="text-button" type="button" disabled={busy} onClick={() => run(unsubscribe)}>Unsubscribe</button>
        </p>
      ) : (
        <form className="newsletter-form" onSubmit={submit}>
          {me.signedIn ? (
            <p>We will use the email address of your account.</p>
          ) : (
            <label className="search-field">
              <Mail size={18} />
              <input type="email" required placeholder="Your email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address" autoComplete="email" />
            </label>
          )}
          <button className="primary-small" type="submit" disabled={busy}>Subscribe</button>
          <p className="newsletter-note">By subscribing you agree to receive the Wayfinder newsletter. You can unsubscribe at any time.</p>
        </form>
      )}
    </section>
  );
}
