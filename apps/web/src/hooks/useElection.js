import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

// Election and "reported / verified" mode live in the URL so links can be shared.
export function useElection() {
  const [sp, setSp] = useSearchParams()
  const [elections, setElections] = useState(null)
  useEffect(() => {
    supabase.from('elections').select('*').order('election_date', { ascending: false }).then(({ data }) => setElections(data ?? []))
  }, [])
  const eid = Number(sp.get('e')) || elections?.[0]?.id || null
  const mode = sp.get('m') === 'verified' ? 'verified' : 'reported'
  const set = (k, v) => { const n = new URLSearchParams(sp); n.set(k, v); setSp(n, { replace: true }) }
  return { elections, eid, election: elections?.find((e) => e.id === eid), mode, setElection: (v) => set('e', v), setMode: (v) => set('m', v) }
}
