import { usePollar } from '@pollar/react-native'
import { Text, TouchableOpacity, View } from 'react-native'

import { chaskiConfig } from './config'

const button = { backgroundColor: '#143b2c', borderRadius: 10, padding: 12, marginVertical: 4 }
const label = { color: '#e7f4ef', fontWeight: '600' as const, textAlign: 'center' as const }

/** Pollar solo se muestra si hay API key pública configurada. */
export const hasPollar = Boolean(chaskiConfig.pollarApiKey)

export function PollarPanel({
  amount = '10000',
  vaultAddress,
  onSelectWorker,
}: {
  amount?: string
  vaultAddress?: string | null
  onSelectWorker?: (address: string) => void
}) {
  const { login, logout, isAuthenticated, walletAddress, createWallet, openRampModal, sendPayment } = usePollar()
  const destination = vaultAddress || chaskiConfig.payRecipient

  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: '#91aaa2', marginBottom: 6 }}>
        Dual auth LATAM: Google + wallet embebida Pollar (gas patrocinado) en paralelo con MWA / Seeker.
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
          ) : onSelectWorker ? (
            <TouchableOpacity style={button} onPress={() => onSelectWorker(walletAddress)}>
              <Text style={label}>Usar esta wallet Pollar como beneficiario (Worker)</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={button}
            onPress={() => openRampModal({ direction: 'buy', country: 'BO', fiat: 'BOB', rail: 'QR', asset: 'USDC' })}
          >
            <Text style={label}>Rampa local (QR / PIX / SPEI → USDC)</Text>
          </TouchableOpacity>
          {destination ? (
            <TouchableOpacity
              style={button}
              onPress={() =>
                void sendPayment({
                  chain: 'SOLANA',
                  destination,
                  amount,
                })
              }
            >
              <Text style={label}>
                {vaultAddress
                  ? 'Fondear Bóveda PDA con Pollar (fees patrocinados)'
                  : 'Pagar con wallet Pollar (fees patrocinados)'}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={button} onPress={() => void logout()}>
            <Text style={label}>Cerrar sesión Pollar</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  )
}
