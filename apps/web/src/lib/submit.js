import { supabase } from './supabase'

// Permanent errors (validation, locked, no permission) must not retry forever.
// Network failures carry no Postgres code or 4xx status, so they are retried.
export const isPermanent = (e) => {
  const s = Number(e?.statusCode ?? e?.status)
  return Boolean(e?.code) || (s >= 400 && s < 500 && s !== 408 && s !== 429)
}

// Safe to run repeatedly: the RPC upserts, image paths are content-addressed, and duplicates are ignored.
export async function sendSubmission(item, puCode) {
  const { data: resultId, error } = await supabase.rpc('submit_result', {
    p_election_id: item.electionId,
    p_accredited: item.figures.accredited,
    p_valid: item.figures.valid,
    p_rejected: item.figures.rejected,
    p_party_votes: item.partyVotes,
  })
  if (error) throw error

  for (const img of item.images) {
    const path = `${puCode}/${resultId}/${img.sha256}.jpg`
    const { error: upErr } = await supabase.storage.from('result-sheets').upload(path, img.blob, { contentType: 'image/jpeg', upsert: false })
    if (upErr && Number(upErr.statusCode) !== 409 && !/exists/i.test(upErr.message)) throw upErr
    const { error: insErr } = await supabase.from('result_images').insert({ result_id: resultId, storage_path: path, sha256: img.sha256 })
    if (insErr && insErr.code !== '23505') throw insErr
  }
  return resultId
}

// A report of something that happened at a polling unit, sent now or when the phone gets signal.
//
// Same shape as `sendSubmission` — the row first, the photos after it, every step tolerating being run
// twice — with one addition. `submit_result` upserts on (election_id, polling_unit_id), so a retried
// result cannot become two results; an incident has no such key, because several people may report the
// same event and each report is real. So the caller supplies `clientRef`, a uuid it mints once when the
// report is written, and the unique index on `incidents.client_ref` (13_incidents.sql) is what makes a
// retry land on the same row rather than beside it. Without it, a queue retrying a lost response on the
// worst network of the day files the same report twice, and the console's count of what happened at a
// unit is wrong in the direction that matters.
export async function sendIncident(item, puCode) {
  const { data: rows, error } = await supabase.from('incidents').upsert({
    client_ref: item.clientRef,
    election_id: item.electionId,
    polling_unit_id: item.pollingUnitId,
    category: item.category,
    severity: item.severity,
    description: item.description,
    occurred_at: item.occurredAt,
  }, { onConflict: 'client_ref', ignoreDuplicates: true }).select('id')
  if (error) throw error

  // On a retry the insert is a no-op and returns nothing, so the row is read back by the same
  // client_ref. The photo loop below then runs again and skips what it already uploaded.
  let incidentId = rows?.[0]?.id
  if (!incidentId) {
    const { data: found, error: readErr } = await supabase.from('incidents')
      .select('id').eq('client_ref', item.clientRef).maybeSingle()
    if (readErr) throw readErr
    incidentId = found?.id
  }
  if (!incidentId) throw new Error('Could not file this report')

  for (const img of item.images ?? []) {
    const path = `${puCode}/${incidentId}/${img.sha256}.jpg`
    const { error: upErr } = await supabase.storage.from('incident-photos').upload(path, img.blob, { contentType: 'image/jpeg', upsert: false })
    if (upErr && Number(upErr.statusCode) !== 409 && !/exists/i.test(upErr.message)) throw upErr
    const { error: insErr } = await supabase.from('incident_images').insert({ incident_id: incidentId, storage_path: path, sha256: img.sha256 })
    if (insErr && insErr.code !== '23505') throw insErr
  }
  return incidentId
}
