import { supabase } from './supabase'

// Calls the admin-users Edge Function (the only place that holds the service_role key).
export async function adminUsers(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    let text = error.message
    const status = error.context?.status
    if (status === 404) text = 'The admin-users function is not deployed yet. See "Deploy the admin-users function" in the README.'
    else {
      try { const j = await error.context.json(); if (j?.error) text = j.error } catch { /* keep message */ }
    }
    throw new Error(text)
  }
  if (data?.error) throw new Error(data.error)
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
