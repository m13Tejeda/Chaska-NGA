import type { AuthUrlOpener, PollarClientConfig } from '@pollar/core'
import { createSecureStoreAdapter } from '@pollar/core/adapters/expo'
import { createAppStateVisibilityProvider } from '@pollar/core/adapters/react-native-appstate'
import { PollarProvider } from '@pollar/react-native'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useState, type PropsWithChildren } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { chaskiConfig } from './config'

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
