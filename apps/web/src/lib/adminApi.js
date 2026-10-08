import { supabase } from './supabase'

// The token the admin-users function will check the caller against.
//
// `functions.invoke` reads the session out of storage itself, and when there is none to read it sends
// the request with no user token at all — with a new-format `sb_...` key it does not even fall back to
// the key. The function then answers "Not signed in", which reads like a permissions fault and sends
// an administrator to look at roles, when what actually happened is that the tab has no session left.
// Ask for it here instead: `getSession()` refreshes an expired session and returns null only when
// there is nothing left to refresh, so a null is a fact about this browser, not a guess about the
// server.
async function callerToken() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token ?? null
}

const SESSION_ENDED = 'Your session has ended. Log in again, then try again.'

// Calls the admin-users Edge Function (the only place that holds the service_role key).
export async function adminUsers(body) {
  const token = await callerToken()
  // Sent from here rather than letting the request go out anonymous: an administrator who is signed
  // out should be told to sign in, not shown a refusal from a function they are entitled to call.
  if (!token) throw Object.assign(new Error(SESSION_ENDED), { friendly: true })

  const { data, error } = await supabase.functions.invoke('admin-users', {
    body,
    // Explicit, so what the function receives is the token this file just checked for rather than
    // whatever the client would otherwise have picked to put in the header.
    headers: { Authorization: `Bearer ${token}` },
  })
  if (error) {
    let text = error.message
    let fromFunction = false
    const status = error.context?.status
    if (status === 401) {
      // The token went out and the server refused it, so the function's own "Not signed in" is the
      // wrong advice — the person is signed in, on this device, right now. Saying so again is worth
      // more than repeating the server's word for it.
      text = 'Your session was not accepted. Log out, sign in again, then retry.'
      fromFunction = true
    } else if (status === 404) {
      text = 'The admin-users function is not deployed yet. See "Deploy the admin-users function" in the README.'
      fromFunction = true
    } else {
      try { const j = await error.context.json(); if (j?.error) { text = j.error; fromFunction = true } } catch { /* keep message */ }
    }
    // `friendly` marks text this project wrote, so lib/messages.js shows it as-is instead of
    // replacing it with the generic fallback. Anything not marked stays mapped, so a raw Postgres
    // message can never reach a user through this path.
    const err = new Error(text)
    err.friendly = fromFunction
    if (status) err.status = status
    throw err
  }
  if (data?.error) throw Object.assign(new Error(data.error), { friendly: true })
  return data
}

// Creates users in batches of 20 and returns one result per input row, in order.
export async function createUsers(users, onProgress) {
  const out = []
  for (let i = 0; i < users.length; i += 20) {
    const chunk = users.slice(i, i + 20)
    const { results } = await adminUsers({ action: 'create_users', users: chunk })
    results.forEach((r) => out[i + r.index] = r)
    onProgress?.(Math.min(i + 20, users.length), users.length)
  }
  return out
}
