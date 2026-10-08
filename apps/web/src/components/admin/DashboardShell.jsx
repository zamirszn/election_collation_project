import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'

// The admin console's own chrome: a sidebar, a top bar, and a content column.
//
// It deliberately does not use components/Layout.jsx. That renders the public marketing header —
// Home, Live results, How it works, FAQ — which is the wrong navigation for
// somebody doing data entry, and which an admin on a phone had to open a hamburger to get past. The
// console is a tool, so it gets a tool's shell, and the public site stays one link away.

// Where the sidebar's collapsed state is remembered. Namespaced, because localhost:5173 serves the
// public site and the console from the same origin and a bare "collapsed" would be a coin toss.
const NAV_KEY = 'admin.nav.collapsed'

const ICONS = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  pin: 'M12 21s7-5.7 7-11a7 7 0 1 0-14 0c0 5.3 7 11 7 11zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  map: 'M9 3 3 5.5v15L9 18l6 3 6-2.5v-15L15 6 9 3zM9 3v15M15 6v15',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  calendar: 'M3 5h18v16H3zM3 9h18M8 3v4M16 3v4',
  flag: 'M5 21V4h14l-2 4 2 4H5',
  users: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-2a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  bars: 'M4 6h16M4 12h16M4 18h16',
  check: 'M20 6 9 17l-5-5',
  // A triangle with a mark in it, drawn as one path with subpaths because that is what Icon renders.
  alert: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01',
}

function Icon({ name }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={ICONS[name] ?? ICONS.grid} />
    </svg>
  )
}

// Grouped the way the work is done, not alphabetically: what you watch, what you load, what you set
// up, and what you look back at.
const NAV = [
  { group: 'Overview', items: [{ to: '/admin', label: 'Dashboard', icon: 'grid', end: true }] },
  {
    group: 'Situation room', items: [
      { to: '/admin/results', label: 'Results', icon: 'chart' },
      { to: '/admin/verify', label: 'Verify results', icon: 'check' },
      // Deliberately next to Verify results: both are the same job — an officer reading what came in
      // from a polling unit and deciding what to do about it. One reads the figures, the other reads
      // what happened while they were being counted.
      { to: '/admin/incidents', label: 'Incidents', icon: 'alert' },
    ],
  },
  {
    group: 'Data', items: [
      { to: '/admin/polling-units', label: 'Polling units', icon: 'pin' },
      { to: '/admin/geography', label: 'Geography', icon: 'map' },
      { to: '/admin/import', label: 'Import results', icon: 'upload' },
    ],
  },
  {
    group: 'Set up', items: [
      { to: '/admin/elections', label: 'Elections', icon: 'calendar' },
      { to: '/admin/parties', label: 'Parties', icon: 'flag' },
      { to: '/admin/users', label: 'Users', icon: 'users' },
    ],
  },
  {
    group: 'Records', items: [
      { to: '/admin/audit', label: 'Audit log', icon: 'list' },
      { to: '/admin/export', label: 'Export', icon: 'download' },
    ],
  },
]

function NavList({ onNavigate, collapsed }) {
  return (
    <nav aria-label="Admin sections" className="space-y-5">
      {NAV.map(({ group, items }) => (
        <div key={group}>
          {/* When the sidebar is collapsed the group headings and the labels go, but only from `lg`
              up: below that the sidebar is a drawer that is either open and full width or shut, so
              hiding the words there would leave a column of unlabelled icons. */}
          <p className={`px-3 text-xs font-bold uppercase tracking-widest text-white/40 ${collapsed ? 'lg:hidden' : ''}`}>{group}</p>
          <ul className="mt-1.5 space-y-0.5">
            {items.map(({ to, label, icon, end }) => (
              <li key={to}>
                <NavLink to={to} end={end} onClick={onNavigate} title={label}
                  aria-label={label}
                  className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium transition-colors ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${isActive ? 'bg-white/15 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}>
                  {({ isActive }) => (
                    <>
                      <Icon name={icon} />
                      <span className={collapsed ? 'lg:hidden' : ''}>{label}</span>
                      {isActive && <span className={`ml-auto h-1.5 w-1.5 rounded-full bg-ng-soft ${collapsed ? 'lg:hidden' : ''}`} aria-hidden="true" />}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

// The width the sidebar is pinned at, shared by the sidebar and the content column beside it — the
// two have to be told the same number or the content slides under the sidebar or floats away from it.
const W_OPEN = 'lg:w-64'
const W_SHUT = 'lg:w-20'
const P_OPEN = 'lg:pl-64'
const P_SHUT = 'lg:pl-20'

export default function DashboardShell({ title, subtitle, actions, children }) {
  const { profile, signOut } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  // Remembered between visits: an administrator who works on a laptop beside the phone they are
  // reading figures from wants the room, and should not have to win it back on every page load.
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(NAV_KEY) === '1' } catch { return false }
  })

  useEffect(() => {
    try { localStorage.setItem(NAV_KEY, collapsed ? '1' : '0') } catch { /* private mode, or storage full: not worth failing a page over */ }
  }, [collapsed])

  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const logOut = async () => { await signOut(); nav('/') }

  const brand = (
    <Link to="/admin" className="flex items-center gap-2.5">
      <img src="/assets/favicon.svg" alt="" width="32" height="32" className="h-8 w-8" />
      <span className={`font-display text-base font-extrabold leading-none text-white ${collapsed ? 'lg:hidden' : ''}`}>
        Results<span className="text-ng-soft">Tracker</span>
      </span>
    </Link>
  )

  return (
    <div className="min-h-screen bg-slate-50">
      <a href="#main" className="skip-link">Skip to content</a>

      {/* Sidebar. Fixed from `lg` up; below that it is a drawer, because a 256 px sidebar on a
          360 px phone leaves nothing for the table it is meant to be navigating. From `lg` up it can
          also be collapsed to its icons, which is a working preference rather than a phone
          concession — on a 1280 px screen the widest tables here still want the extra 176 px. */}
      <aside id="admin-sidebar"
        className={`fixed inset-y-0 left-0 z-50 w-64 overflow-y-auto bg-slate-950 px-3 py-5 transition-[width] duration-200 lg:translate-x-0 ${collapsed ? W_SHUT : W_OPEN} ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center justify-between gap-1 px-2">
          {brand}
          {/* Collapse, desktop only. The drawer on a phone is already out of the way when it is shut,
              so a second way to shrink it would be a control with nothing to do. */}
          <button type="button" onClick={() => setCollapsed((c) => !c)}
            className="ml-auto hidden rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white lg:block"
            aria-expanded={!collapsed} aria-controls="admin-sidebar"
            title={collapsed ? 'Expand the menu' : 'Collapse the menu'}
            aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <button type="button" className="rounded-lg p-2 text-white/70 hover:bg-white/10 lg:hidden"
            onClick={() => setOpen(false)} aria-label="Close menu">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="mt-6"><NavList onNavigate={() => setOpen(false)} collapsed={collapsed} /></div>
        <div className={`mt-8 border-t border-white/10 px-3 pt-4 ${collapsed ? 'lg:hidden' : ''}`}>
          <Link to="/" className="text-sm text-white/60 underline hover:text-white">View the public site</Link>
        </div>
      </aside>

      {open && <button type="button" className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)} />}

      <div className={`transition-[padding] duration-200 ${collapsed ? P_SHUT : P_OPEN}`}>
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
          <div className="flex items-center gap-3 px-4 py-3">
            <button type="button" className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 lg:hidden"
              onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} aria-controls="admin-sidebar">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d={ICONS.bars} /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-lg font-bold text-slate-900">{title}</h1>
              {subtitle && <p className="truncate text-sm text-slate-500">{subtitle}</p>}
            </div>
            <div className="flex items-center gap-2">
              {actions}
              <span className="hidden text-right text-sm sm:block">
                <span className="block font-medium leading-tight text-slate-800">{profile?.full_name}</span>
                <span className="block text-xs leading-tight text-slate-500">Administrator</span>
              </span>
              <button onClick={logOut} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Log out
              </button>
            </div>
          </div>
        </header>

        <main id="main" className="px-4 py-6 sm:px-7 sm:py-8">{children}</main>
      </div>
    </div>
  )
}
