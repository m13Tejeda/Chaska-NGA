import { chaskiConfig } from './config'

/** Solana Pay: enlace estándar, escaneable por Phantom/Solflare desde otro dispositivo. */
export function solanaPayUrl({
  recipient = chaskiConfig.payRecipient,
  amount,
  splToken,
  label = 'Chaski',
  message = 'Pago de pacto',
}: {
  recipient?: string
  amount: string
  splToken?: string
  label?: string
  message?: string
}) {
  if (!recipient) return ''
  const params = new URLSearchParams({ amount, label, message })
  if (splToken) params.set('spl-token', splToken)
  return `solana:${recipient}?${params.toString()}`
}

export type ParsedSolanaPay = {
  recipient: string
  amount: string | null
  splToken: string | null
  label: string | null
  message: string | null
  pactId: string | null
  raw: string
}

/** Lee un URI `solana:` escaneado y extrae el recipient y, si viene, el pactId. */
export function parseSolanaPayUri(uri: string): ParsedSolanaPay {
  const raw = uri.trim()
  if (!/^solana:/i.test(raw)) throw new Error('No es un URI Solana Pay (solana:)')

  const separator = raw.indexOf('?')
  const recipient = (separator === -1 ? raw.slice('solana:'.length) : raw.slice('solana:'.length, separator)).trim()
  if (!recipient) throw new Error('URI Solana Pay sin recipient')

  const params = new URLSearchParams(separator === -1 ? '' : raw.slice(separator + 1))
  const message = params.get('message')
  const pactId = params.get('pactId') ?? message?.match(/\bp-[A-Za-z0-9-]+\b/)?.[0] ?? null

  return {
    recipient,
    amount: params.get('amount'),
    splToken: params.get('spl-token'),
    label: params.get('label'),
    message,
    pactId,
    raw,
  }
}
