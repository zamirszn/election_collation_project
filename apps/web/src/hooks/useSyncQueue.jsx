import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { useAuth } from './useAuth'
import { supabase } from '../lib/supabase'
import { enqueue, listQueue, removeItem } from '../lib/queue'
import { sendSubmission, sendIncident, isPermanent } from '../lib/submit'
import { friendlyError } from '../lib/messages'

const Ctx = createContext(null)

// What a queued item is. Results are keyed per election because an agent files exactly one per polling
// unit; an incident is keyed per incident, because a unit can have several on the same day.
//
// `kind` is absent on every item already sitting in an agent's IndexedDB from the installed PWA, which
// is why it defaults to 'result' everywhere it is read — the alternative is an agent mid-election
// opening the app to find their unsent results in a queue that no longer knows what they are.
const kindOf = (item) => item.kind ?? 'result'
const queueId = (item, userId) => (kindOf(item) === 'incident'
  ? `${userId}:incident:${item.clientRef}`
  : `${userId}:${item.electionId}`)

export function SyncProvider({ children }) {
  const { profile } = useAuth()
  const [items, setItems] = useState([])
  const [syncing, setSyncing] = useState(false)
  // Set when a round actually sends something. The agent Home watches it so a result that goes
  // through does not simply vanish from the list with no word — the queue row disappearing is the
  // only feedback there used to be, and it is indistinguishable from the row being discarded.
  const [lastSent, setLastSent] = useState(null)
  const running = useRef(false)
  const puCode = useRef(null)

  const refresh = useCallback(async () => {
    const all = await listQueue().catch(() => [])
    setItems(profile ? all.filter((i) => i.userId === profile.id) : [])
  }, [profile])

  // Sends every queued item. Returns outcomes keyed by item id.
  const sync = useCallback(async () => {
    if (!profile || profile.role !== 'agent' || running.current) return {}
    running.current = true; setSyncing(true)
    const outcomes = {}
    let sent = 0
    try {
      if (!puCode.current) {
        const { data } = await supabase.from('polling_units').select('pu_code').eq('id', profile.polling_unit_id).maybeSingle()
        puCode.current = data?.pu_code
      }
      if (!puCode.current) return outcomes
      const queued = (await listQueue()).filter((i) => i.userId === profile.id && i.state !== 'failed')
      for (const item of queued) {
        const isIncident = kindOf(item) === 'incident'
        try {
          const resultId = isIncident
            ? await sendIncident(item, puCode.current)
            : await sendSubmission(item, puCode.current)
          await removeItem(item.id)
          sent++
          outcomes[item.id] = { status: 'sent', resultId, at: new Date().toISOString() }
        } catch (e) {
          // The text that reaches an agent is a sentence, not the database's own words. The raw
          // message still goes to the console for anyone debugging the device.
          console.error('submission failed', e)
          const message = friendlyError(e, isIncident ? 'send your incident report' : 'send your results')
          if (isPermanent(e)) {
            await enqueue({ ...item, state: 'failed', error: message, errorCode: e?.code ?? null })
            outcomes[item.id] = { status: 'failed', error: message }
          } else {
            outcomes[item.id] = { status: 'queued' }
            break // offline: stop and retry later
          }
        }
      }
    } finally {
      running.current = false; setSyncing(false); await refresh()
      if (sent > 0) setLastSent({ at: Date.now(), count: sent })
    }
    return outcomes
  }, [profile, refresh])

  const submit = useCallback(async (item) => {
    const id = queueId(item, profile.id)
    await enqueue({ ...item, userId: profile.id, id, state: 'pending', createdAt: Date.now() })
    await refresh()
    const out = await sync()
    return out[id] ?? { status: 'queued' }
  }, [profile, sync, refresh])

  const discard = useCallback(async (id) => { await removeItem(id); await refresh() }, [refresh])

  useEffect(() => {
    refresh(); sync()
    const on = () => sync()
    window.addEventListener('online', on)
    const t = setInterval(on, 30000)
    return () => { window.removeEventListener('online', on); clearInterval(t) }
  }, [refresh, sync])

  return <Ctx.Provider value={{ items, syncing, submit, sync, discard, lastSent }}>{children}</Ctx.Provider>
}

export const useSyncQueue = () => useContext(Ctx)
