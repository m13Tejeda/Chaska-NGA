import { transact } from '@solana-mobile/mobile-wallet-adapter-protocol'

/**
 * Firma de transacciones con Mobile Wallet Adapter real (mismo canal que usa
 * el template Wallet UI). La API prepara la tx; la clave del usuario nunca sale
 * del wallet (Phantom, Solflare, Fake Wallet).
 */
export async function signWithMwa(base64Transaction: string): Promise<string> {
  return transact(async (wallet) => {
    await wallet.authorize({
      identity: { name: 'Chaski', uri: 'https://chaski.app', icon: 'https://chaski.app/icon.png' },
    })
    const { signed_payloads } = await wallet.signTransactions({ payloads: [base64Transaction] })
    const signed = signed_payloads[0]
    if (!signed) throw new Error('El wallet no devolvió la transacción firmada')
    return signed
  })
}
