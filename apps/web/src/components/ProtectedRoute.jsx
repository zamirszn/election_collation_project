import { Button } from './ui/button'
import { Navigate, useNavigate } from 'react-router-dom'
import Layout from './Layout'
import { useAuth, homeForRole } from '../hooks/useAuth'

// UI-level routing only. Real authorisation is enforced by RLS in Supabase.
//
// The states below used to render a bare <p> outside Layout: no header, no footer, no navigation and
// no way to log out. An admin who had not finished setting an account up would land on a sentence
// with nothing to do next and no way off the page — so every one of them now renders inside the
// normal shell, with the one action that is actually useful (log out and try another account).
export default function ProtectedRoute({ roles, children }) {
  const { session, profile, loading, signOut } = useAuth()
  const nav = useNavigate()

  const logOut = async () => { await signOut(); nav('/') }

  if (loading) return <Layout><p className="text-slate-500">Loading…</p></Layout>
  if (!session) return <Navigate to="/login" replace />

  if (!profile) return (
    <Layout title="Your account is not ready yet">
      <p className="text-slate-700">
        Your login works, but no role has been set for it yet. An administrator has to choose whether
        you are an agent, an officer or an admin before this portal will open.
      </p>
      <p className="mt-2 text-slate-700">Contact your coordinator and tell them the account below needs a role.</p>
      <p className="mt-2 font-mono text-sm text-slate-500">{session.user?.email || session.user?.phone}</p>
      <Button className=" mt-6" onClick={logOut}>Log out</Button>
    </Layout>
  )

  if (profile.disabled) return (
    <Layout title="This account has been disabled">
      <p className="text-slate-700">
        This account has been switched off, so it cannot be used to sign in to the portal. Your
        coordinator can turn it back on.
      </p>
      <Button className=" mt-6" onClick={logOut}>Log out</Button>
    </Layout>
  )

  if (roles && !roles.includes(profile.role)) return <Navigate to={homeForRole(profile.role)} replace />
  return children
}
