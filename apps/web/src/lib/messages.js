// One place where a failure becomes a sentence a person can act on.
//
// The rule this module exists to enforce: no database's own words may reach a user. "new row violates
// row-level security policy for table \"results\"" tells an agent standing in a school compound
// nothing, and it tells them the wrong thing — it reads as "you did something wrong" when the real
// cause is usually a session that has quietly expired. "duplicate key value violates unique
// constraint \"lgas_state_id_name_key\"" is unreadable even for the admin who can fix it, and it
// hides which of four names it is talking about.
//
// The raw text is not thrown away. audit_log already keeps it for anything the server logs, and the
// support code printed at the end of the fallback is derived from the message, so a screenshot of
// one sentence is enough to find the real error again.

// A failure that never reached the server. supabase-js surfaces these as a TypeError with a message
// from the platform ("Failed to fetch" in Chrome, "Load failed" in Safari, "NetworkError when
// attempting to fetch resource" in Firefox), and they carry no code and no status — which is exactly
// what distinguishes them from a rejection the server actually made.
const OFFLINE = /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet|err_network|network connection|connection (refused|lost|closed)|socket hang ?up|websocket/i

// Postgres and PostgREST codes this app can actually produce, each with what the person should do
// about it. Deliberately not exhaustive: an unmapped code falls through to the fallback, which is
// still a plain sentence plus a code worth quoting.
const BY_CODE = {
  // --- integrity ---
  '23505': 'There is already one of these with the same name or code. Give this one a different name.',
  '23503': 'This is still used elsewhere, so it cannot be removed. Move or delete what is using it first.',
  '23502': 'Something that has to be filled in was left blank. Fill it in and try again.',
  '23514': 'Those figures do not add up, so nothing was saved. Check them against the sheet and try again.',
  '22P02': 'One of the values was not in the form expected. Check it and try again.',
  '22007': 'That date could not be read. Pick it again from the calendar.',
  '22008': 'That date is out of range. Check the year.',
  '22001': 'One of the entries is longer than the field allows. Shorten it and try again.',

  // --- permission and session ---
  '42501': 'You do not have permission to do that. If you think you should, ask an administrator.',
  '42P01': 'The app asked for something this version of the server does not have. This is a fault in the app — please report it.',
  'PGRST301': 'Your session has ended. Log in again and retry.',
  'PGRST302': 'Your session has ended. Log in again and retry.',
  'PGRST116': 'That record could not be found. It may have been deleted by someone else — go back and reload.',

  // --- server busy ---
  '40001': 'The server was busy and the change was not saved. Try again.',
  '40P01': 'The server was busy and the change was not saved. Try again.',
  '53300': 'The server is handling too much at once. Wait a moment and try again.',
  '53400': 'This took longer than the server allows. Try again, or do it in smaller batches.',
  '57014': 'The server stopped this because it took too long. Try again, or do it in smaller batches.',

  // --- Supabase Auth ---
  'invalid_credentials': 'That phone/email or password is not correct.',
  'email_not_confirmed': 'This account has not been confirmed yet. Ask your coordinator to finish setting it up.',
  'phone_not_confirmed': 'This account has not been confirmed yet. Ask your coordinator to finish setting it up.',
  'user_not_found': 'That phone/email or password is not correct.',
  'weak_password': 'That password is too short. Use at least 8 characters.',
  'over_email_send_rate_limit': 'Too many messages have been sent just now. Wait a few minutes and try again.',
  'over_request_rate_limit': 'Too many attempts just now. Wait a few minutes and try again.',
  'user_already_exists': 'An account with that phone/email already exists.',
  'signup_disabled': 'New accounts cannot be created from here. An administrator has to add you.',
  'session_expired': 'Your session has ended. Log in again and retry.',
  'session_not_found': 'Your session has ended. Log in again and retry.',

  // --- Storage ---
  '404': 'That file is no longer on the server. It may have been removed.',
  '413': 'That file is too large to send. Try a smaller photo.',
}

// HTTP statuses, for the failures that arrive with a status but no code.
const BY_STATUS = {
  '401': 'Your session has ended. Log in again and retry.',
  '403': 'You do not have permission to do that. If you think you should, ask an administrator.',
  '404': 'That was not found on the server. It may have been removed — go back and reload.',
  '408': 'The server took too long to answer. Try again.',
  '413': 'That file is too large to send. Try a smaller photo.',
  '429': 'Too many attempts just now. Wait a few minutes and try again.',
  '500': 'The server had a problem on its side. Try again in a moment.',
  '502': 'The server is not reachable right now. Try again in a moment.',
  '503': 'The server is down for a moment. Try again shortly.',
  '504': 'The server took too long to answer. Try again.',
}

// Short, stable, quotable. A code from the server is used as-is because it is what appears in the
// logs; anything else is fingerprinted so the same fault always prints the same code.
function supportCode(error, raw) {
  const code = error?.code ?? error?.statusCode ?? error?.status
  if (code != null && String(code).trim() !== '') return String(code).slice(0, 12)
  let h = 0
  for (let i = 0; i < raw.length; i++) h = (Math.imul(h, 31) + raw.charCodeAt(i)) | 0
  return Math.abs(h).toString(36).slice(0, 4).toUpperCase().padStart(4, '0')
}

// True when the request never reached the server (or the answer never came back). Exported because
// a caller sometimes has to decide *how* to recover, not just what to say: retrying is right for a
// dropped connection and pointless for a rejection.
export function isOffline(error) {
  if (!error) return false
  if (error.code || error.status) return false
  return OFFLINE.test(String(error.message ?? error ?? '')) || (typeof navigator !== 'undefined' && navigator.onLine === false)
}

// `action` describes what the person was trying to do, in their words: 'save this', 'delete BRASS 1',
// 'load the list', 'sign you in'. It only appears in the fallback sentence, where there is nothing
// more specific to say.
export function friendlyError(error, action = 'save this') {
  if (!error) return ''

  const raw = String(error.message ?? error ?? '')
  const code = error.code ?? error.statusCode ?? error.status
  const status = Number(error.statusCode ?? error.status)

  // A message this app wrote itself — the admin-users Edge Function's rejections, for instance —
  // is already a sentence aimed at a person, and replacing it with the generic fallback would throw
  // away the only useful thing about it. Marked explicitly at the point it is thrown, so a raw
  // database message can never be passed through by accident.
  if (error.friendly && raw) return raw

  // A code from the server means the request got there, so this is never a network problem.
  const known = code != null ? BY_CODE[String(code)] : null
  if (known) return known

  if (isOffline(error)) {
    return 'We could not reach the server. Check your connection and try again.'
  }

  if (Number.isFinite(status) && BY_STATUS[status]) return BY_STATUS[status]

  return `Something went wrong trying to ${action}. Try again — if it keeps failing, quote code ${supportCode(error, raw)}.`
}
