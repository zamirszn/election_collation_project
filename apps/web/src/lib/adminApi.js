import { supabase } from './supabase'

// Calls the admin-users Edge Function (the only place that holds the service_role key).
export async function adminUsers(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    let text = error.message
    let fromFunction = false
    const status = error.context?.status
    if (status === 404) text = 'The admin-users function is not deployed yet. See "Deploy the admin-users function" in the README.'
    else {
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
