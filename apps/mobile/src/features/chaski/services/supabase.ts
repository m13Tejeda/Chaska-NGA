import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'

import type { Evidence, Pact, PactDetail } from '../api'
import { chaskiConfig } from '../config'

export const realtimeEnabled = Boolean(chaskiConfig.supabaseUrl && chaskiConfig.supabaseAnonKey)

/** Cliente Supabase del móvil: solo usa la anon key; el service role se queda en apps/api. */
export const supabase: SupabaseClient | null = realtimeEnabled
  ? createClient(chaskiConfig.supabaseUrl, chaskiConfig.supabaseAnonKey, {
      realtime: { params: { eventsPerSecond: 5 } },
    })
  : null

/** Suscripción Realtime: el pacto y su evidencia se refrescan sin polling. */
type InitialPact = Pick<PactDetail, 'pact' | 'evidence' | 'snapshotUrl'> | null

export function usePactRealtime(id: string, initial: InitialPact) {
  // Derivar del prop durante el render evita llamar a setState dentro del efecto.
  const [state, setState] = useState(() => ({
    id,
    initial,
    pact: initial?.pact ?? null,
    evidence: initial?.evidence ?? [],
    snapshotUrl: initial?.snapshotUrl ?? null,
  }))
  if (state.id !== id || state.initial !== initial) {
    setState({
      id,
      initial,
      pact: initial?.pact ?? null,
      evidence: initial?.evidence ?? [],
      snapshotUrl: initial?.snapshotUrl ?? null,
    })
  }

  useEffect(() => {
    if (!supabase) return

    const channel = supabase
      .channel(`pact:${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pacts', filter: `id=eq.${id}` }, (payload) =>
        setState((current) => ({ ...current, pact: payload.new as Pact })),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'evidence', filter: `pact_id=eq.${id}` },
        (payload) =>
          setState((current) => ({
            ...current,
            evidence: [payload.new as Evidence, ...current.evidence],
          })),
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [id])

  return { pact: state.pact, evidence: state.evidence, snapshotUrl: state.snapshotUrl, realtimeEnabled }
}
