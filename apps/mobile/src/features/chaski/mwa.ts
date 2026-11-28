import { getBase64Decoder, getBase64Encoder, getTransactionCodec } from '@solana/kit'
import type { useMobileWallet } from '@wallet-ui/react-native-kit'

type SignTransactions = ReturnType<typeof useMobileWallet>['signTransactions']

/**
 * Firma con Mobile Wallet Adapter real (Phantom, Solflare, Fake Wallet) a través
 * del conector MWA que ya monta `MobileWalletProvider`. La API prepara la tx y el
 * backend nunca ve la clave del creador; aquí solo se envía el payload firmado.
 */
export async function signWithMwa(base64Transaction: string, signTransactions: SignTransactions): Promise<string> {
  const bytes = getBase64Encoder().encode(base64Transaction)
  const transaction = getTransactionCodec().decode(bytes) as Parameters<SignTransactions>[0]
  const signed = await signTransactions(transaction)
  return getBase64Decoder().decode(getTransactionCodec().encode(signed))
}
