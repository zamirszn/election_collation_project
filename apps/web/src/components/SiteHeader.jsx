import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, homeForRole } from '../hooks/useAuth'
import { Button } from './ui/button'

const RESULTS_PATHS = /^\/(results|state|lga|ward|pu)(\/|$)/

export default function SiteHeader() {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [pathname])
  const link = 'rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-950'
  const active = 'bg-ng-soft text-ng-deep'
  const onResults = RESULTS_PATHS.test(pathname)
  const items = (
    <>
      <NavLink to="/" end className={({isActive}) => `${link} ${isActive ? active : ''}`}>Home</NavLink>
      <Link to="/results" className={`${link} ${onResults ? active : ''}`}>Live results</Link>
      <Link to="/elections" className={`${link} ${pathname === '/elections' ? active : ''}`}>Nigerian elections</Link>
      <Link to="/#how-it-works" className={link}>How it works</Link>
      <Link to="/#faq" className={link}>FAQ</Link>
    </>
  )
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5" aria-label="Results Tracker home">
          <img src="/assets/favicon.svg" alt="" width="36" height="36" className="h-9 w-9" />
          <span className="font-display text-lg font-extrabold leading-none text-slate-950">Results<span className="text-ng">Tracker</span></span>
        </Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">{items}</nav>
        <div className="flex items-center gap-2">
          {session && profile ? (
            <>
              <Button asChild size="sm"><Link to={homeForRole(profile.role)} className="hidden sm:inline-flex">My portal</Link></Button>
              <Button variant="outline" size="sm" className="hidden sm:inline-flex" onClick={async()=>{await signOut();nav('/')}}>Log out</Button>
            </>
          ) : <Button asChild size="sm"><Link to="/login">Agent login</Link></Button>}
          <Button variant="outline" size="icon" className="lg:hidden" aria-label="Menu" aria-expanded={open} aria-controls="mobile-nav" onClick={()=>setOpen(v=>!v)}>
            <span className="text-lg">{open ? '×' : '☰'}</span>
          </Button>
        </div>
      </div>
      {open && <nav id="mobile-nav" className="flex flex-col gap-1 border-t border-slate-100 bg-white px-4 py-3 lg:hidden" aria-label="Main">{items}{session&&profile&&<button onClick={async()=>{await signOut();nav('/')}} className={`${link} text-left`}>Log out</button>}</nav>}
    </header>
  )
}
