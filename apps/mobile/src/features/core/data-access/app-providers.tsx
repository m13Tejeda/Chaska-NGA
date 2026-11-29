import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HeroUINativeProvider } from 'heroui-native/provider'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import type { PropsWithChildren, ReactNode } from 'react'

import { ClusterProvider, useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { createClusterProps } from '@/features/cluster/data-access/create-cluster-props'
import { ChaskiAuthProviders } from '@/features/chaski/services/pollar'
import { ChaskiMobileWalletProvider } from '@/features/chaski/services/seeker'
import { ShellUiThemeStatusBar } from '@/features/shell/ui/shell-ui-theme-status-bar'

const queryClient = new QueryClient()
const clusterConfig = createClusterProps()

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
        <QueryClientProvider client={queryClient}>
          <ClusterProvider store={clusterConfig.store}>
            <AppWalletProviders>{children}</AppWalletProviders>
          </ClusterProvider>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  )
}

function AppWalletProviders({ children }: PropsWithChildren) {
  const { cluster } = useAppCluster()

  return (
    <ChaskiMobileWalletProvider cluster={cluster}>
      <ChaskiAuthProviders>
        <View className="flex-1 bg-white dark:bg-black">
          {children}
          <ShellUiThemeStatusBar />
        </View>
      </ChaskiAuthProviders>
    </ChaskiMobileWalletProvider>
  )
}
