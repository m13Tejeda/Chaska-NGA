import { usePollar } from '@pollar/react-native'
import { Text, TouchableOpacity, View } from 'react-native'

import { chaskiConfig } from './config'

const button = { backgroundColor: '#143b2c', borderRadius: 10, padding: 12, marginVertical: 6 }
const label = { color: '#e7f4ef', fontWeight: '600' as const }

/** Pollar solo se muestra si hay API key pública configurada. */
export const hasPollar = Boolean(chaskiConfig.pollarApiKey)

export function PollarPanel({ amount = '10000' }: { amount?: string }) {
  const { login, logout, isAuthenticated, walletAddress, createWallet, openRampModal, sendPayment } =
    usePollar()

  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: '#91aaa2', marginBottom: 6 }}>
        Dual auth: Google + wallet embebida Pollar. Tu wallet MWA sigue disponible en la pestaña Wallet.
      </Text>
      {!isAuthenticated ? (
        <TouchableOpacity style={button} onPress={() => login({ provider: 'google' })}>
          <Text style={label}>Entrar con Google (Pollar)</Text>
        </TouchableOpacity>
      ) : (
        <>
          <Text style={{ color: '#4ade9b' }}>Sesión activa · {walletAddress ?? 'sin wallet'}</Text>
          {!walletAddress ? (
            <TouchableOpacity style={button} onPress={() => void createWallet()}>
              <Text style={label}>Crear wallet embebida</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={button}
            onPress={() =>
              openRampModal({ direction: 'buy', country: 'BO', fiat: 'BOB', rail: 'QR', asset: 'USDC' })
            }
          >
            <Text style={label}>Rampa local (PIX / QR / SPEI)</Text>
          </TouchableOpacity>
          {chaskiConfig.payRecipient ? (
            <TouchableOpacity
              style={button}
              onPress={() =>
                void sendPayment({
                  chain: 'SOLANA',
                  destination: chaskiConfig.payRecipient,
                  amount,
                })
              }
            >
              <Text style={label}>Pagar con wallet Pollar (fees patrocinados)</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={button} onPress={() => void logout()}>
            <Text style={label}>Salir</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  )
}
