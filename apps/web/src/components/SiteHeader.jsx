import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, homeForRole } from '../hooks/useAuth'

const RESULTS_PATHS = /^\/(results|state|lga|ward|pu)(\/|$)/

export default function SiteHeader() {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [pathname])

  const link = 'rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'
  const active = 'bg-ng-soft text-ng-dark'
  const onResults = RESULTS_PATHS.test(pathname)

  const items = (
    <>
      <NavLink to="/" end className={({ isActive }) => `${link} ${isActive ? active : ''}`}>Home</NavLink>
      <Link to="/results" className={`${link} ${onResults ? active : ''}`}>Live results</Link>
      <Link to="/elections" className={`${link} ${pathname === '/elections' ? active : ''}`}>Nigerian elections</Link>
      <Link to="/#how-it-works" className={link}>How it works</Link>
      <Link to="/#faq" className={link}>FAQ</Link>
    </>
  )

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      {/* h-16 rather than py-3: pages that stick a second bar under this one (the live results
          breadcrumb) need the header's height to be an exact, stated number, not whatever the
          tallest button happens to be. The 1px border sits below the 64px, so `top-16` lines up. */}
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
        <Link to="/" className="flex items-center gap-2.5" aria-label="Results Tracker home">
          <img src="/assets/favicon.svg" alt="" width="36" height="36" className="h-9 w-9" />
          {/* The wordmark is dropped below sm: at 360px it pushed the login button into two lines,
              which then overran the fixed 64px. The logo mark still carries the link. */}
          <span className="hidden font-display text-lg font-extrabold leading-none text-slate-900 sm:inline">Results<span className="text-ng">Tracker</span></span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">{items}</nav>

        <div className="flex items-center gap-2">
          {session && profile ? (
            <>
              <Link to={homeForRole(profile.role)} className="rounded-lg bg-ng px-4 py-2 text-sm font-semibold text-white hover:bg-ng-dark">My portal</Link>
              <button onClick={async () => { await signOut(); nav('/') }} className="hidden rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:block">Log out</button>
            </>
          ) : (
            <Link to="/login" className="rounded-lg bg-ng px-4 py-2 text-sm font-semibold text-white hover:bg-ng-dark">Agent login</Link>
          )}
          <button
            type="button"
            className="rounded-lg border border-slate-300 p-2 text-slate-700 lg:hidden"
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((v) => !v)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" className="flex flex-col border-t border-slate-200 bg-white px-4 py-3 lg:hidden" aria-label="Main">
          {items}
          {session && profile && (
            <button onClick={async () => { await signOut(); nav('/') }} className={`${link} text-left`}>Log out</button>
          )}
        </nav>
      )}
    </header>
  )
}
