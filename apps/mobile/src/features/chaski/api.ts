import { route } from './config'

export type Pact = {
  id: string
  pda: string
  status: 'pending' | 'released' | 'refunded'
  audit_verdict: 'approved' | 'rejected' | null
  amount: string
  deadline: string
  criteria_hash?: string
  evidence_hash?: string | null
  signature?: string | null
  source_url?: string | null
  criteria?: string
  transcript?: string | null
}

export type Evidence = {
  source_url?: string
  snapshot_sha256?: string
  verdict?: string
  confidence?: number | string
  rationale?: string
  injected?: boolean
}

export type PactDetail = { pact: Pact; evidence: Evidence[]; snapshotUrl: string | null }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(route(path), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
  return body as T
}

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  getPact: (id: string) => request<PactDetail>(`/pacts/${encodeURIComponent(id)}`),
  prepare: (input: Record<string, unknown>) =>
    request<{
      transaction: string
      pda: string
      vault: string
      blockhash: string
      pactId: string
      criteriaHash: number[]
      verifierAgent: string
    }>(
      '/pacts/prepare',
      { method: 'POST', body: JSON.stringify(input) },
    ),
  submit: (pactId: string, signedTransaction: string) =>
    request<{ signature: string }>('/pacts/submit', {
      method: 'POST',
      body: JSON.stringify({ pactId, signedTransaction }),
    }),
  audit: (id: string, sourceUrl: string, speak = true) =>
    request<{
      verdict: string
      evidenceHash: string
      signature: string
      rationale: string
      injected: boolean
      audioBase64?: string
    }>(`/pacts/${encodeURIComponent(id)}/audit`, {
      method: 'POST',
      body: JSON.stringify({ sourceUrl, speak }),
    }),
  saveFieldEvidence: (id: string, input: { photoBase64: string; latitude: number; longitude: number }) =>
    request<{ path: string; url: string | null }>(`/pacts/${encodeURIComponent(id)}/evidence`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  prepareRefund: (id: string) =>
    request<{ transaction: string }>(`/pacts/${encodeURIComponent(id)}/refund/prepare`, {
      method: 'POST',
      body: '{}',
    }),
  transcribe: async (uri: string, name: string, type: string) => {
    const form = new FormData()
    form.append('audio', { uri, name, type } as unknown as Blob)
    const response = await fetch(route('/voice/transcribe'), { method: 'POST', body: form })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
    return String(body.text ?? '')
  },
  speakUrl: (text: string) => route(`/voice/speak?text=${encodeURIComponent(text)}`),
  agentUrl: () => request<{ signedUrl: string }>('/voice/agent-url'),
}
