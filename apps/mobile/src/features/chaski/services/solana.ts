import { transact, type Web3MobileWallet } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js'
import { getBase64Decoder, getBase64Encoder, getTransactionCodec } from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'

import { chaskiConfig } from '../config'

// Único punto de importación del SDK de Solana/MWA para las pantallas de Chaski.
export { useMobileWallet }
export type { Address } from '@solana/kit'
export type { AppIdentity, SolanaCluster } from '@wallet-ui/react-native-kit'

export type SignTransactions = ReturnType<typeof useMobileWallet>['signTransactions']
type TransactionToSign = Exclude<Parameters<SignTransactions>[0], readonly unknown[]>

/** Contrato de sesión del protocolo MWA 3.0.2 expuesto por el adaptador web3js. */
export type MwaProtocolSession = Pick<Web3MobileWallet, 'authorize' | 'deauthorize' | 'getCapabilities'>

/**
 * Expone la sesión MWA nativa del protocolo 3.0.2 (`@solana-mobile/mobile-wallet-adapter-protocol-web3js`)
 * para flujos que necesitan hablar directamente con el wallet. La app sigue firmando
 * con el conector de `@wallet-ui/react-native-kit`, así que esto no abre sesiones extra.
 */
export function withMwaProtocolSession<TResult>(callback: (wallet: Web3MobileWallet) => TResult): Promise<TResult> {
  return transact(callback)
}

/**
 * Devuelve el payload base64 que espera `POST /pacts/submit` a partir de la
 * transacción ya firmada por la sesión MWA.
 */
export function mwaSignedTransactionPayload(signedTransaction: TransactionToSign): string {
  return getBase64Decoder().decode(getTransactionCodec().encode(signedTransaction))
}

/**
 * Firma con Mobile Wallet Adapter real (Phantom, Solflare, Fake Wallet) a través
 * del conector MWA que ya monta `MobileWalletProvider`. La API prepara la tx y el
 * backend nunca ve la clave del creador; aquí solo se envía el payload firmado.
 */
export async function signWithMwa(base64Transaction: string, signTransactions: SignTransactions): Promise<string> {
  const bytes = getBase64Encoder().encode(base64Transaction)
  const transaction = getTransactionCodec().decode(bytes) as TransactionToSign
  const signed = await signTransactions(transaction)
  return mwaSignedTransactionPayload(signed)
}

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
