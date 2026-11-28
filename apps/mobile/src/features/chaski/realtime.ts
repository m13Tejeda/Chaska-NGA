import { createClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'

import { chaskiConfig } from './config'
import type { Evidence, Pact } from './api'

const enabled = Boolean(chaskiConfig.supabaseUrl && chaskiConfig.supabaseAnonKey)
const supabase = enabled
  ? createClient(chaskiConfig.supabaseUrl, chaskiConfig.supabaseAnonKey, {
      realtime: { params: { eventsPerSecond: 5 } },
    })
  : null

/** Suscripción Realtime: el pacto y su evidencia se refrescan sin polling. */
export function usePactRealtime(id: string, initial: { pact: Pact; evidence: Evidence[] } | null) {
  const [pact, setPact] = useState<Pact | null>(initial?.pact ?? null)
  const [evidence, setEvidence] = useState<Evidence[]>(initial?.evidence ?? [])

  useEffect(() => {
    setPact(initial?.pact ?? null)
    setEvidence(initial?.evidence ?? [])
    if (!supabase) return

    const channel = supabase
      .channel(`pact:${id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pacts', filter: `id=eq.${id}` },
        (payload) => setPact(payload.new as Pact),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'evidence', filter: `pact_id=eq.${id}` },
        (payload) => setEvidence((current) => [payload.new as Evidence, ...current]),
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [id, initial])

  return { pact, evidence, realtimeEnabled: enabled }
}
