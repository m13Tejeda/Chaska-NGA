import { transact, type Web3MobileWallet } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js'
import { getBase64Decoder, getBase64Encoder, getTransactionCodec } from '@solana/kit'
import type { useMobileWallet } from '@wallet-ui/react-native-kit'

type SignTransactions = ReturnType<typeof useMobileWallet>['signTransactions']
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
