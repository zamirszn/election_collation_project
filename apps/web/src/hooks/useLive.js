import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// Loads data, then refreshes it when results change (realtime) and every 20 seconds as a safety net.
// Realtime only delivers rows the viewer may read, so public viewers also rely on the timed refresh.
export function useLive(load, deps = [], everyMs = 20000) {
  const [state, setState] = useState({ data: null, loading: true, error: null, updatedAt: null })
  const loadRef = useRef(load)
  loadRef.current = load

  const run = useCallback(async () => {
    try {
      const data = await loadRef.current()
      setState({ data, loading: false, error: null, updatedAt: new Date() })
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e?.code || e?.status ? e : (e?.message || 'Could not load data') }))
    }
  }, [])

  useEffect(() => { setState((s) => ({ ...s, loading: true })); run() }, [run, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let t
    const soon = () => { clearTimeout(t); t = setTimeout(run, 1500) }
    const ch = supabase.channel(`live-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'results' }, soon).subscribe()
    const iv = setInterval(() => { if (!document.hidden) run() }, everyMs)
    return () => { clearTimeout(t); clearInterval(iv); supabase.removeChannel(ch) }
  }, [run, everyMs])

  return state
}