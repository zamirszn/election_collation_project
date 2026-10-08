import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase, isConfigured } from '../lib/supabase'
import { normalizePhone } from '../lib/phone'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(isConfigured)

  const loadProfile = useCallback(async (userId) => {
    if (!userId) return setProfile(null)
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
    setProfile(data ?? null)
  }, [])

  useEffect(() => {
    if (!isConfigured) return
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await loadProfile(data.session?.user.id)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      loadProfile(s?.user.id)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  const signIn = async (identifier, password) => {
    // Agents may log in with phone or email.
    const creds = identifier.includes('@') ? { email: identifier, password } : { phone: normalizePhone(identifier), password }
    const res = await supabase.auth.signInWithPassword(creds)
    if (res.error) return res
    // The profile arrives on onAuthStateChange a tick later, which is too late for the caller to act
    // on: without this it has no role to navigate by and everyone ends up on the public home. Read it
    // here and hand it back, so the one who knows the destination is the one who just signed in.
    const { data, error } = await supabase.from('profiles').select('*').eq('id', res.data.user.id).maybeSingle()
    // A failed read is not an account without a role. Say so, rather than sending a signed-in person
    // to the screen that tells them to ask an administrator for one.
    if (error) return { error }
    setProfile(data ?? null)
    return { ...res, profile: data ?? null }
  }
  const signOut = () => supabase.auth.signOut()

  return (
    <AuthContext.Provider value={{ session, profile, loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

export const homeForRole = (role) =>
  ({ agent: '/agent', ward_officer: '/officer', lga_officer: '/officer', admin: '/admin' })[role] ?? '/'
