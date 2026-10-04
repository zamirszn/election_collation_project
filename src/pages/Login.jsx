import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import Layout from '../components/Layout'
import { useAuth, homeForRole } from '../hooks/useAuth'
import { isConfigured } from '../lib/supabase'

export default function Login() {
  const { signIn, session, profile } = useAuth()
  const nav = useNavigate()
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (session && profile) return <Navigate to={homeForRole(profile.role)} replace />

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { error } = await signIn(id.trim(), pw)
    setBusy(false)
    if (error) setErr('Phone/email or password is incorrect.')
    else nav('/')
  }

  return (
    <Layout>
      <form onSubmit={submit} className="mx-auto max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">Log in</h1>
        {!isConfigured && <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">Supabase keys are missing. Copy .env.example to .env and fill them in.</p>}
        <label className="block text-sm font-medium">Phone or email
          <input className="input mt-1" value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" required />
        </label>
        <label className="block text-sm font-medium">Password
          <input className="input mt-1" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required />
        </label>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="text-xs text-slate-500">Accounts are created by an admin. Forgot your password? Contact your coordinator.</p>
      </form>
    </Layout>
  )
}
