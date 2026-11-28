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
