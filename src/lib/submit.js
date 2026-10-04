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
