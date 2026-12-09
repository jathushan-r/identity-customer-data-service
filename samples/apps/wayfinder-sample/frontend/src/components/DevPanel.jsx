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

import { ExternalLink, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useCatalog, useSession } from '../session.jsx';

const TABS = ['Activity', 'Profile', 'Scoring', 'Matching', 'Session'];
const POLL_MS = 2000;

const Json = ({ value }) =>
  value === undefined || value === null ? <span className="dev-muted">none</span> : <pre className="dev-json">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>;

function Row({ entry }) {
  const [open, setOpen] = useState(false);
  const time = new Date(entry.ts).toLocaleTimeString([], { hour12: false });
  if (entry.kind === 'note') {
    return (
      <div className="dev-row dev-row--note">
        <span className="dev-time">{time}</span>
        <span>● {entry.action}</span>
      </div>
    );
  }
  const tone = entry.status === 0 || entry.status >= 400 ? 'err' : 'ok';
  const hasBodies = entry.request !== undefined || entry.response !== undefined;
  return (
    <div className="dev-row">
      <button className="dev-row-head" type="button" disabled={!hasBodies} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="dev-time">{time}</span>
        <span className="dev-action">{entry.action}</span>
        <span className={`dev-status dev-status--${tone}`}>{entry.status || 'ERR'}</span>
        <span className="dev-ms">{entry.ms} ms</span>
      </button>
      <div className="dev-line"><span className={`dev-method dev-method--${entry.method}`}>{entry.method}</span><span className="dev-path">{entry.path}</span></div>
      {open && (
        <div className="dev-detail">
          <div className="dev-label">Request</div>
          <Json value={entry.request} />
          <div className="dev-label">Response</div>
          <Json value={entry.response} />
        </div>
      )}
    </div>
  );
}

function ActivityTab({ trace, onClear }) {
  const list = useRef(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [trace.length]);
  return (
    <>
      <div className="dev-toolbar">
        <span>{trace.filter((t) => t.kind === 'call').length} calls from this session</span>
        <button type="button" className="dev-button" onClick={onClear}>Clear log</button>
      </div>
      <div className="dev-scroll" ref={list}>
        {trace.length === 0 ? <p className="dev-empty">Accept personalization and browse: every call the server makes to CDD for you shows up here.</p> : trace.map((e) => <Row key={e.id} entry={e} />)}
      </div>
    </>
  );
}

function ProfileTab({ state }) {
  const { profile, session, profileError } = state;
  if (!profile) return <p className="dev-empty">{profileError || 'There is no profile yet. A guest profile is created when you accept personalization.'}</p>;
  return (
    <div className="dev-scroll">
      <dl className="dev-kv">
        <dt>Profile</dt><dd className="dev-mono">{profile.profileId}</dd>
        <dt>User</dt><dd className="dev-mono">{profile.userId || 'none (guest)'}</dd>
        <dt>Personalization</dt><dd>{session.consent === true ? 'on' : session.consent === false ? 'off' : 'not answered'}</dd>
      </dl>
      <h3 className="dev-h">Linked profiles</h3>
      {profile.linkedProfiles.length === 0 ? (
        <p className="dev-empty">{profile.guestBecameAccount ? 'The guest profile became the account profile, so there was nothing to merge.' : profile.mergedTo ? `This profile was merged into ${profile.mergedTo.profileId}.` : 'No guest profile is linked to this profile yet.'}</p>
      ) : (
        <ul className="dev-links">
          {profile.linkedProfiles.map((l) => (
            <li key={l.profileId}>
              <span className="dev-mono">{l.profileId}</span>
              <span className="dev-muted">{l.reason}</span>
              {l.thisBrowser && <em className="tag">this browser</em>}
            </li>
          ))}
        </ul>
      )}
      <h3 className="dev-h">As CDD returned it to this app</h3>
      <p className="dev-hint">Filtered by the consent recorded on this profile.</p>
      <Json value={{ identity_attributes: profile.identityAttributes, traits: profile.traits }} />
    </div>
  );
}

function ScoringTab({ state }) {
  const { destinationById } = useCatalog();
  const { scoring } = state;
  if (!scoring) return <p className="dev-empty">Scoring needs a profile and personalization on. Accept personalization, then view, explore and save destinations.</p>;
  const name = (id) => destinationById(id)?.name || id;
  return (
    <div className="dev-scroll">
      <dl className="dev-kv">
        <dt>Score</dt><dd><strong>{scoring.derived}</strong></dd>
        <dt>Stored in CDD</dt><dd>{scoring.stored ?? 'not yet'} <span className="dev-muted">(traits.engagement_score)</span></dd>
      </dl>
      <p className="dev-hint">
        Each destination counts once per interaction: viewed +{scoring.points.viewed}, itinerary opened +{scoring.points.explored}, saved +{scoring.points.saved}.
      </p>
      <h3 className="dev-h">By destination</h3>
      {scoring.items.length === 0 ? <p className="dev-empty">No interactions yet.</p> : (
        <table className="dev-table">
          <thead><tr><th>Destination</th><th>Viewed</th><th>Explored</th><th>Saved</th><th>Points</th></tr></thead>
          <tbody>
            {scoring.items.map((i) => (
              <tr key={i.id}><td>{name(i.id)}</td><td>{i.viewed ? '✓' : ''}</td><td>{i.explored ? '✓' : ''}</td><td>{i.saved ? '✓' : ''}</td><td>{i.points}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <h3 className="dev-h">Recommendations</h3>
      <ul className="dev-links">
        {scoring.recommendations.map((r) => <li key={r.id}><span>{name(r.id)}</span><span className="dev-muted">{r.reason}</span></li>)}
      </ul>
    </div>
  );
}

const MATCHING_UNAVAILABLE = {
  'signed-in': 'Email matching runs for guests only. Sign out to try it.',
  'not-local': 'Email matching is available when the app and CDD run on localhost.',
};

function MatchingTab({ state, onSubmitted }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  if (state.matching !== 'available') return <p className="dev-empty">{MATCHING_UNAVAILABLE[state.matching]}</p>;
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.dev.matchEmail(email);
      setResult('Submitted. Check the review queue or the Console for a merge or a review task.');
      setEmail('');
      onSubmitted();
    } catch (err) {
      setResult(err.message);
    }
    setBusy(false);
  };
  return (
    <div className="dev-scroll">
      <p className="dev-hint">
        Send an email address to CDD identity resolution. It goes to a new, separate profile that this session never uses,
        so try an address that is equal or similar to one of an existing account. Use a test environment.
      </p>
      <form className="dev-form" onSubmit={submit}>
        <input type="email" required placeholder="you@example.org" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address to match" />
        <button type="submit" className="dev-button dev-button--accent" disabled={busy}>Submit for matching</button>
      </form>
      {result && <p className="dev-hint" role="status">{result}</p>}
    </div>
  );
}

function SessionTab({ state, onReset }) {
  const { session } = state;
  return (
    <div className="dev-scroll">
      <dl className="dev-kv">
        <dt>Visitor</dt><dd>{session.state}</dd>
        <dt>Personalization</dt><dd>{session.consent === true ? 'on' : session.consent === false ? 'off' : 'not answered'}</dd>
        <dt>Newsletter</dt><dd>{session.newsletter ? 'subscribed' : 'not subscribed'}</dd>
        <dt>Unification</dt><dd>{{ none: 'not started', pending: 'in progress', done: 'complete', error: 'did not complete' }[session.unify]}</dd>
        <dt>Guest profile</dt><dd className="dev-mono">{session.guestProfileId || 'none'}</dd>
      </dl>
      <h3 className="dev-h">Start over</h3>
      <p className="dev-hint">Ends this session and clears the log, so you can try again as a new visitor. Nothing is deleted in CDD.</p>
      <button type="button" className="dev-button dev-button--accent" onClick={onReset}><RotateCcw size={14} /> Start over as a new visitor</button>
    </div>
  );
}

export function DevPanel({ onClose }) {
  const { version } = useSession();
  const [tab, setTab] = useState('Activity');
  const [state, setState] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setState(await api.dev.state());
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load, version]);

  const clearLog = async () => {
    await api.dev.clearLog();
    load();
  };
  const reset = async () => {
    try {
      const { redirect } = await api.dev.reset();
      window.location.assign(redirect);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <aside id="developer-view" className="dev-panel" aria-label="Developer view">
      <header className="dev-header">
        <strong>Developer view</strong>
        <span className="dev-header-actions">
          {state?.reviewQueue && <a className="dev-link" href="/admin" target="_blank" rel="noopener">Review queue <ExternalLink size={12} aria-hidden="true" /></a>}
          <button type="button" className="dev-icon" onClick={onClose} aria-label="Close developer view"><X size={16} /></button>
        </span>
      </header>
      <nav className="dev-tabs">
        {TABS.map((t) => (
          <button key={t} type="button" className={`dev-tab${tab === t ? ' dev-tab--active' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      {error && <p className="dev-error">{error}</p>}
      {state && tab === 'Activity' && <ActivityTab trace={state.trace} onClear={clearLog} />}
      {state && tab === 'Profile' && <ProfileTab state={state} />}
      {state && tab === 'Scoring' && <ScoringTab state={state} />}
      {state && tab === 'Matching' && <MatchingTab state={state} onSubmitted={load} />}
      {state && tab === 'Session' && <SessionTab state={state} onReset={reset} />}
    </aside>
  );
}
