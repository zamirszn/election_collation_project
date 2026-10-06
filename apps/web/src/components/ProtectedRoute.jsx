import { Navigate } from 'react-router-dom'
import { useAuth, homeForRole } from '../hooks/useAuth'

// UI-level routing only. Real authorisation is enforced by RLS in Supabase.
export default function ProtectedRoute({ roles, children }) {
  const { session, profile, loading } = useAuth()
  if (loading) return <p className="p-6 text-slate-500">Loading…</p>
  if (!session) return <Navigate to="/login" replace />
  if (!profile) return <p className="p-6">Your account has no role yet. Ask an admin to finish setting it up.</p>
  if (profile.disabled) return <p className="p-6">This account has been disabled. Contact your coordinator.</p>
  if (roles && !roles.includes(profile.role)) return <Navigate to={homeForRole(profile.role)} replace />
  return children
}
