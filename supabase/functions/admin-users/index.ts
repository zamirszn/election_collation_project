// Edge Function: admin-users
// Creates logins and resets passwords. This needs the service_role key, which must never reach the browser,
// so it lives here. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions automatically.
//
// The function checks the caller itself (valid session + role "admin" + not disabled), so deploy it with
// --no-verify-jwt (see README). Every request is refused unless the caller is an active admin.
//
// Actions:
//   { action: "create_users", users: [{ role, full_name, email?, phone?, password, pu_code?, ward_id?, lga_id? }] }   (max 25)
//   { action: "reset_password", user_id, password }

import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const ROLES = ['agent', 'ward_officer', 'lga_officer', 'admin']
const MAX_USERS_PER_CALL = 25

// Same rules as src/lib/phone.js: Nigerian local numbers (0801...) become +234801...
function normalizePhone(input: unknown): string {
  const raw = String(input ?? '').trim().replace(/[\s()-]/g, '')
  if (!raw) return ''
  if (raw.startsWith('+')) return raw
  if (/^0\d{10}$/.test(raw)) return '+234' + raw.slice(1)
  if (/^234\d{10}$/.test(raw)) return '+' + raw
  return raw
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // 1. Who is calling, and are they an active admin?
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return json({ error: 'Not signed in' }, 401)
  const { data: who, error: whoErr } = await admin.auth.getUser(token)
  if (whoErr || !who?.user) return json({ error: 'Not signed in' }, 401)
  const callerId = who.user.id
  const { data: me } = await admin.from('profiles').select('role, disabled').eq('id', callerId).maybeSingle()
  if (me?.role !== 'admin' || me.disabled) return json({ error: 'Admins only' }, 403)

  let body: any
  try { body = await req.json() } catch { return json({ error: 'Invalid request' }, 400) }

  const audit = (action: string, record_id: string, new_data: unknown) =>
    admin.from('audit_log').insert({ actor: callerId, action, table_name: 'profiles', record_id, new_data })

  // 2. Reset a password.
  if (body.action === 'reset_password') {
    const { user_id, password } = body
    if (typeof user_id !== 'string' || typeof password !== 'string' || password.length < 8)
      return json({ error: 'A user and a password of at least 8 characters are required' }, 400)
    const { error } = await admin.auth.admin.updateUserById(user_id, { password })
    if (error) return json({ error: error.message }, 400)
    await audit('RESET_PASSWORD', user_id, null) // the password itself is never logged
    return json({ ok: true })
  }

  // 3. Create users, one result per row so a bad row never blocks the rest.
  if (body.action === 'create_users') {
    const users = Array.isArray(body.users) ? body.users : []
    if (!users.length || users.length > MAX_USERS_PER_CALL)
      return json({ error: `Send between 1 and ${MAX_USERS_PER_CALL} users per request` }, 400)

    const results: { index: number; ok: boolean; user_id?: string; error?: string }[] = []

    for (const [index, u] of users.entries()) {
      const fail = (error: string) => results.push({ index, ok: false, error })
      const role = String(u.role ?? 'agent')
      const full_name = String(u.full_name ?? '').trim()
      const email = String(u.email ?? '').trim().toLowerCase()
      const phone = normalizePhone(u.phone)
      const password = String(u.password ?? '')

      if (!ROLES.includes(role)) { fail('Unknown role'); continue }
      if (!full_name) { fail('Name is required'); continue }
      if (!email && !phone) { fail('An email or a phone number is required'); continue }
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { fail('Email looks invalid'); continue }
      if (phone && !/^\+\d{8,15}$/.test(phone)) { fail('Phone number looks invalid'); continue }
      if (password.length < 8) { fail('Password must be at least 8 characters'); continue }

      // Resolve the assignment for the role.
      let polling_unit_id: number | null = null
      let ward_id: number | null = null
      let lga_id: number | null = null
      if (role === 'agent') {
        const code = String(u.pu_code ?? '').trim()
        if (!code) { fail('pu_code is required for agents'); continue }
        const { data: pu } = await admin.from('polling_units').select('id').eq('pu_code', code).maybeSingle()
        if (!pu) { fail(`Unknown polling unit code "${code}"`); continue }
        polling_unit_id = pu.id
      } else if (role === 'ward_officer') {
        ward_id = Number(u.ward_id) || null
        if (!ward_id) { fail('A ward is required for ward officers'); continue }
      } else if (role === 'lga_officer') {
        lga_id = Number(u.lga_id) || null
        if (!lga_id) { fail('An LGA is required for LGA officers'); continue }
      }

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        ...(email ? { email, email_confirm: true } : {}),
        ...(phone ? { phone, phone_confirm: true } : {}),
        password,
      })
      if (createErr || !created?.user) { fail(createErr?.message ?? 'Could not create the login'); continue }

      const { error: profErr } = await admin.from('profiles').insert({
        id: created.user.id, full_name, phone: phone || null, email: email || null,
        role, polling_unit_id, ward_id, lga_id,
      })
      if (profErr) {
        await admin.auth.admin.deleteUser(created.user.id) // never leave a login without a role
        fail(profErr.message)
        continue
      }
      await audit('CREATE_USER', created.user.id, { role, full_name, polling_unit_id, ward_id, lga_id })
      results.push({ index, ok: true, user_id: created.user.id })
    }
    return json({ results })
  }

  return json({ error: 'Unknown action' }, 400)
})
