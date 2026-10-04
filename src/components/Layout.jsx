import { Link, useNavigate } from 'react-router-dom'
import { useAuth, homeForRole } from '../hooks/useAuth'

export default function Layout({ title, children }) {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-ng text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link to="/" className="text-lg font-bold">Results Tracker</Link>
          <nav className="flex items-center gap-3 text-sm">
            {session && profile ? (
              <>
                <Link to={homeForRole(profile.role)} className="underline">My portal</Link>
                <button onClick={async () => { await signOut(); nav('/') }} className="rounded bg-white/15 px-3 py-1.5">Log out</button>
              </>
            ) : (
              <Link to="/login" className="rounded bg-white/15 px-3 py-1.5">Agent login</Link>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        {title && <h1 className="mb-4 text-2xl font-bold">{title}</h1>}
        {children}
      </main>
      <footer className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-center text-xs text-slate-600">
        Unofficial party/observer result tracking tool. Not an official INEC platform. Only INEC’s collation and the IReV portal are legally authoritative.
      </footer>
    </div>
  )
}
