import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  FiActivity, FiBarChart2, FiBookmark, FiCalendar,
  FiCompass, FiFilm, FiSearch, FiServer, FiShare2, FiTv, FiUsers, FiDownloadCloud
} from 'react-icons/fi';
import AuthControl from './AuthControl.jsx';
import NotificationBell from './NotificationBell.jsx';
import PresenceIndicator from './PresenceIndicator.jsx';

function SidebarLink({ to, end = false, icon: Icon, children }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => 'ao-sidebar-link' + (isActive ? ' is-active' : '')}>
      <Icon className="ao-sidebar-icon" size={17} strokeWidth={1.7} aria-hidden="true" />
      <span>{children}</span>
    </NavLink>
  );
}

function SidebarGroup({ label, children }) {
  return (
    <div className="ao-sidebar-group">
      <span className="ao-sidebar-label">{label}</span>
      {children}
    </div>
  );
}

export default function NavigationShell({ onSearch, onSettings, showSearch = true }) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const submit = event => {
    event.preventDefault();
    const term = query.trim();
    if (!term) return;
    if (onSearch) onSearch(event, term);
    else navigate('/?q=' + encodeURIComponent(term));
  };

  return (
    <>
      <aside className="ao-sidebar" aria-label="AniOrbit navigation">
        <Link to="/" className="ao-sidebar-brand ao-brand" aria-label="AniOrbit home">
          <span>Ani</span><span>Orbit</span>
        </Link>

        <nav className="ao-sidebar-nav" aria-label="Main navigation">
          <SidebarGroup label="Explore">
            <SidebarLink to="/" end icon={FiCompass}>Discover</SidebarLink>
            <SidebarLink to="/tv" icon={FiTv}>TV Shows</SidebarLink>
            <SidebarLink to="/schedule" icon={FiCalendar}>Schedule</SidebarLink>
          </SidebarGroup>

          <SidebarGroup label="Your library">
            <SidebarLink to="/lists" icon={FiBookmark}>My Lists</SidebarLink>
            <SidebarLink to="/tracking" icon={FiActivity}>Tracking</SidebarLink>
            <SidebarLink to="/stats" icon={FiBarChart2}>Statistics</SidebarLink>
          </SidebarGroup>

          <SidebarGroup label="Integrations">
            <SidebarLink to="/sonarr" icon={FiServer}>Sonarr</SidebarLink>
            <SidebarLink to="/radarr" icon={FiFilm}>Radarr</SidebarLink>
            <SidebarLink to="/webtorrent" icon={FiDownloadCloud}>WebTorrent</SidebarLink>
          </SidebarGroup>

          <SidebarGroup label="Community">
            <SidebarLink to="/community" icon={FiUsers}>Community</SidebarLink>
            <SidebarLink to="/shared-lists" icon={FiShare2}>Shared Lists</SidebarLink>
          </SidebarGroup>
        </nav>

        <div className="ao-sidebar-bottom">
          <span className="ao-sidebar-bottom-rule" />
          <span>Discover · Watch · Keep track</span>
        </div>
      </aside>

      <header className="ao-appbar ao-topbar">
        <div className="ao-appbar-inner">
          {showSearch ? (
            <form className="ao-search" onSubmit={submit} role="search">
              <FiSearch aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Search anime..."
                aria-label="Search Anime"
                autoComplete="off"
                required
              />
              <button type="submit" aria-label="Search">Search</button>
            </form>
          ) : (
            <span className="ao-appbar-context">AniOrbit</span>
          )}

          <div className="ao-header-actions">
            <PresenceIndicator />
            <NotificationBell />
            <AuthControl />
            {onSettings && (
              <button type="button" className="ao-settings-trigger" onClick={onSettings} aria-label="Open settings">
                Settings
              </button>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
