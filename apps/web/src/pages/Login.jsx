import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import Layout from '../components/Layout'
import { useAuth, homeForRole } from '../hooks/useAuth'
import { isConfigured } from '../lib/supabase'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Button } from '../components/ui/button'
import { Alert } from '../components/ui/alert'

export default function Login(){
 const {signIn,session,profile}=useAuth(); const nav=useNavigate()
 const [id,setId]=useState(''),[pw,setPw]=useState(''),[err,setErr]=useState(''),[busy,setBusy]=useState(false)
 if(session&&profile)return <Navigate to={homeForRole(profile.role)} replace/>
 const submit=async e=>{e.preventDefault();setBusy(true);setErr('');const {error}=await signIn(id.trim(),pw);setBusy(false);if(error)setErr('Phone/email or password is incorrect.');else nav('/')}
 return <Layout><div className="flex min-h-[70vh] items-center justify-center py-8"><Card className="w-full max-w-md shadow-lg shadow-slate-200/60"><CardHeader className="space-y-2 p-6 sm:p-8"><div className="mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-ng-soft"><img src="/assets/favicon.svg" alt="" className="h-8 w-8"/></div><CardTitle className="text-2xl">Welcome back</CardTitle><CardDescription>Sign in to your ResultsTracker portal.</CardDescription></CardHeader><CardContent className="p-6 pt-0 sm:p-8 sm:pt-0">
 {!isConfigured&&<Alert className="mb-5">Supabase keys are missing. Copy <code>.env.example</code> to <code>.env</code> and fill them in.</Alert>}
 <form onSubmit={submit} className="space-y-5"><label className="block text-sm font-semibold text-slate-800">Phone or email<Input className="mt-2" value={id} onChange={e=>setId(e.target.value)} autoComplete="username" required/></label>
 <label className="block text-sm font-semibold text-slate-800">Password<Input className="mt-2" type="password" value={pw} onChange={e=>setPw(e.target.value)} autoComplete="current-password" required/></label>
 {err&&<Alert variant="destructive">{err}</Alert>}<Button className="w-full" size="lg" disabled={busy}>{busy?'Signing in…':'Sign in'}</Button>
 <p className="text-center text-xs leading-5 text-slate-500">Accounts are created by an administrator. Forgot your password? Contact your coordinator.</p></form>
 </CardContent></Card></div></Layout>
}
