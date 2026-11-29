import type { AuthUrlOpener, PollarClientConfig } from '@pollar/core'
import { createSecureStoreAdapter } from '@pollar/core/adapters/expo'
import { createAppStateVisibilityProvider } from '@pollar/core/adapters/react-native-appstate'
import { usePollar, PollarProvider } from '@pollar/react-native'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useState, type PropsWithChildren } from 'react'
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native'

import { chaskiConfig } from '../config'

/** Pollar solo se muestra si hay API key pública configurada. */
export const hasPollar = Boolean(chaskiConfig.pollarApiKey)

const openAuthUrl: AuthUrlOpener = async ({ getUrl, redirectUri, signal }) => {
  if (signal.aborted) return
  const url = await getUrl()
  if (!url) return
  await WebBrowser.openAuthSessionAsync(url, redirectUri)
}

/**
 * Dual auth: Pollar (Google + wallet embebida) convive con MWA, que se monta
 * fuera de este provider en `app-providers.tsx`.
 */
function ConfiguredPollarProvider({ children }: PropsWithChildren) {
  const [config, setConfig] = useState<PollarClientConfig | null>(null)

  useEffect(() => {
    let mounted = true
    void (async () => {
      const storage = await createSecureStoreAdapter()
      const visibilityProvider = await createAppStateVisibilityProvider()
      if (!mounted) return
      // Objetos estables: Pollar remonta a los hijos si alguna referencia cambia.
      setConfig({
        apiKey: chaskiConfig.pollarApiKey,
        storage,
        visibilityProvider,
        oauthRedirectUri: chaskiConfig.pollarRedirect,
        openAuthUrl,
      })
    })()
    return () => {
      mounted = false
    }
  }, [])

  if (!config) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    )
  }
  return <PollarProvider config={config}>{children}</PollarProvider>
}

export function ChaskiAuthProviders({ children }: PropsWithChildren) {
  if (!hasPollar) return <>{children}</>
  return <ConfiguredPollarProvider>{children}</ConfiguredPollarProvider>
}

const button = { backgroundColor: '#143b2c', borderRadius: 10, padding: 12, marginVertical: 4 }
const label = { color: '#e7f4ef', fontWeight: '600' as const, textAlign: 'center' as const }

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
