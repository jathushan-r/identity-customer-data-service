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

import { ChevronDown, Code2, Heart, LogOut, Plane } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { useSession } from '../session.jsx';

export function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Wayfinder home">
      <span className="brand-mark">
        <Plane size={22} />
      </span>
      <span>Wayfinder</span>
    </Link>
  );
}

function AccountMenu({ name, onSignOut }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const escape = (e) => {
      if (e.key === 'Escape' && open) {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div className="account-menu-wrap" ref={ref}>
      <button ref={trigger} className="user-chip" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="user-chip-avatar">{name.slice(0, 1).toUpperCase()}</span>
        <span className="user-chip-text">
          <span className="user-chip-name">{name}</span>
        </span>
        <ChevronDown size={16} className={`user-chip-chevron${open ? ' user-chip-chevron--open' : ''}`} />
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <Link className="account-menu-item" role="menuitem" to="/trips" onClick={() => setOpen(false)}>
            <Heart size={16} /> Your trips
          </Link>
          <button className="account-menu-item" role="menuitem" type="button" onClick={onSignOut}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function Header({ developerViewOpen, onToggleDeveloperView }) {
  const { me, signOut } = useSession();
  const saved = me?.trips.saved.length || 0;
  return (
    <header className="site-header">
      <Brand />
      <nav className="header-nav" aria-label="Main">
        <NavLink to="/" end>Explore</NavLink>
        <NavLink to="/trips">Your trips{saved > 0 && <span className="count-badge">{saved}</span>}</NavLink>
      </nav>
      <div className="auth-cluster">
        <button
          className="developer-toggle"
          type="button"
          aria-label="Developer view"
          aria-expanded={developerViewOpen}
          aria-controls={developerViewOpen ? 'developer-view' : undefined}
          title="Developer view (`)"
          onClick={onToggleDeveloperView}
        >
          <Code2 size={18} aria-hidden="true" />
          <span className="developer-toggle-label">Developer view</span>
        </button>
        {me?.signedIn ? <AccountMenu name={me.user.name} onSignOut={signOut} /> : me && <a className="primary-small" href="/login">Sign in</a>}
      </div>
    </header>
  );
}
