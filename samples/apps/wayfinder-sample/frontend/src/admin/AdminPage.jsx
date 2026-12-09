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

import { useCallback, useEffect, useState } from 'react';
import { createApiClient } from '../api.js';

const REASONS = {
  BELOW_AUTO_MERGE_THRESHOLD: 'Similar, but below the automatic unification score',
  CONFLICTING_EVIDENCE: 'Other rules disagree',
  DISCRIMINATING_MISMATCH: 'A value that has to match differs',
  WEAK_SOLE_EVIDENCE: 'Only weak evidence agrees',
  COMMON_VALUE: 'The matching value is common',
  AUTO_MERGE_DISABLED: 'Automatic unification is off',
  REJECTION_RECONSIDERED: 'Rejected before, with stronger evidence now',
  AUTO_MERGE_FAILED: 'Automatic unification did not complete',
  MERGED_WITH_ANOTHER_PROFILE: 'One profile was merged meanwhile',
};

const call = createApiClient('/api/admin/session');

const pct = (n) => (typeof n === 'number' ? `${Math.round(n * 100)}%` : '–');

function Side({ label, profile, other }) {
  if (!profile) return <div className="review-side"><strong>{label}</strong><p className="dev-muted">Not available</p></div>;
  const differs = (key) => other && profile[key] && other[key] && profile[key] !== other[key];
  return (
    <div className="review-side">
      <strong>{label}</strong>
      <dl>
        <dt>Email</dt><dd className={differs('email') ? 'review-diff' : ''}>{profile.email || '–'}</dd>
        <dt>Name</dt><dd className={differs('name') ? 'review-diff' : ''}>{profile.name || '–'}</dd>
        <dt>Account</dt><dd>{profile.account ? 'has an account' : 'no account'}</dd>
        <dt>Created</dt><dd>{profile.createdAt ? new Date(profile.createdAt).toLocaleString() : '–'}</dd>
        <dt>Profile</dt><dd className="dev-mono">{profile.id}</dd>
      </dl>
    </div>
  );
}

function Task({ task, canDecide, onDecided }) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const decide = async (decision) => {
    setBusy(true);
    setError('');
    try {
      await call('POST', `/api/admin/reviews/${task.id}/resolve`, { decision, ...(notes.trim() && { notes: notes.trim() }) });
      onDecided();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <article className="review-task" data-task={task.id}>
      <div className="review-sides">
        <Side label="Incoming profile" profile={task.incoming} other={task.candidate} />
        <Side label="Possible match" profile={task.candidate} other={task.incoming} />
      </div>
      <table className="dev-table">
        <thead><tr><th>Rule</th><th>Matched as</th><th>Verdict</th><th>Score</th></tr></thead>
        <tbody>
          {task.rules.map((r) => (
            <tr key={r.name}><td>{r.name}{r.primary ? ' (deciding)' : ''}</td><td>{r.attribute}, {r.method === 'fuzzy' ? 'tolerant' : 'exact'}</td><td>{r.verdict}</td><td>{pct(r.score)}</td></tr>
          ))}
        </tbody>
      </table>
      <ul className="review-reasons">{task.reasons.map((code) => <li key={code}>{REASONS[code] || code}</li>)}</ul>
      {canDecide && (
        <div className="review-actions">
          <input type="text" maxLength={500} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
          <button type="button" className="primary-small" disabled={busy} onClick={() => decide('APPROVED')}>Merge</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => decide('REJECTED')}>Keep separate</button>
        </div>
      )}
      {error && <p className="review-error" role="alert">{error}</p>}
    </article>
  );
}

/** The review queue. Reviewer roles in the Identity Server decide who can view it and who can decide. */
export default function AdminPage() {
  const [state, setState] = useState('loading'); // loading | unavailable | setup | signedOut | ready
  const [tasks, setTasks] = useState([]);
  const [canDecide, setCanDecide] = useState(false);
  const [message, setMessage] = useState('');
  const params = new URLSearchParams(window.location.search);

  const load = useCallback(async () => {
    try {
      const session = await call('GET', '/api/admin/session');
      if (!session.signedIn) return setState('signedOut');
      setCanDecide(session.canDecide);
      setTasks((await call('GET', '/api/admin/reviews')).tasks);
      setMessage('');
      setState('ready');
    } catch (err) {
      if (err.status === 404) { setMessage(err.message); return setState('unavailable'); }
      if (err.status === 503) { setMessage(err.message); return setState('setup'); }
      if (err.status === 401) return setState('signedOut');
      setMessage(err.message);
      setState('ready');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const signOut = async () => {
    await call('POST', '/api/admin/logout', {}).catch(() => {});
    setTasks([]);
    setState('signedOut');
  };

  if (state === 'loading') return <main className="review-page"><p role="status">Loading review queue…</p></main>;
  if (state === 'unavailable') return <main className="review-page"><a href="/">← Back to Wayfinder</a><h1>Review queue</h1><p className="review-intro">{message}</p></main>;
  return (
    <main className="review-page">
      <header className="review-head">
        <div><a href="/">← Back to Wayfinder</a><h1>Review queue</h1></div>
        {state === 'ready' && (
          <div>
            <button type="button" className="secondary-button" onClick={load}>Refresh</button>{' '}
            <button type="button" className="text-button" onClick={signOut}>Sign out</button>
          </div>
        )}
      </header>
      <p className="review-intro">Pairs of profiles that Customer Data Directory found similar, but not similar enough to merge on its own. For reviewers only.</p>
      {state === 'setup' && <p className="review-error" role="alert">{message}</p>}
      {state === 'signedOut' && (
        <>
          {params.get('error') === 'denied' && <p className="review-error" role="alert">That account has no review role. Ask an administrator to assign it "Review administrator" or "Review viewer" in the Identity Server Console.</p>}
          {params.get('error') === 'signin' && <p className="review-error" role="alert">Sign-in did not complete. Try again.</p>}
          <a className="primary-small" href="/admin/login">Sign in to review</a>
        </>
      )}
      {state === 'ready' && (
        <>
          {message && <p className="review-error" role="alert">{message}</p>}
          {!canDecide && <p className="review-intro">You can view the queue. Deciding a match needs the "Review administrator" role.</p>}
          {tasks.length === 0 && !message && <p className="empty-note">Nothing is waiting for review.</p>}
          {tasks.map((t) => <Task key={t.id} task={t} canDecide={canDecide} onDecided={load} />)}
        </>
      )}
    </main>
  );
}
