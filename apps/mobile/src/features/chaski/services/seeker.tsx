import { getPrimarySkrDomain } from '@solana-mobile/skr-domain'
import { hasSeekerGenesisToken } from '@solana-mobile/skr-genesis-token'
import type { Address } from '@solana/kit'
import { createSolanaRpc } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { MobileWalletProvider, type AppIdentity, type SolanaCluster } from '@wallet-ui/react-native-kit'
import type { PropsWithChildren } from 'react'
import { Text, type StyleProp, type TextStyle } from 'react-native'

// SGT y .skr viven en mainnet aunque la app apunte a Devnet.
export const mainnetRpc = createSolanaRpc('https://api.mainnet-beta.solana.com')

/** Texto exacto de la insignia de verificación Seeker (0% fee). */
export const SEEKER_BADGE_LABEL = 'Seeker Verified — 0% Fee'

/** Identidad MWA presentada por Phantom/Solflare/Seeker al autorizar la sesión. */
export const chaskiAppIdentity: AppIdentity = { name: 'Chaski · PactoVoice', uri: 'chaski://auth' }

/** Único punto donde se monta el proveedor MWA de Solana Mobile / Seeker. */
export function ChaskiMobileWalletProvider({ cluster, children }: PropsWithChildren<{ cluster: SolanaCluster }>) {
  return (
    <MobileWalletProvider cluster={cluster} identity={chaskiAppIdentity}>
      {children}
    </MobileWalletProvider>
  )
}

/** Verifica el Seeker Genesis Token (SGT) de la wallet conectada. */
export function useHasSeekerGenesisToken(address: Address) {
  return useQuery({
    queryFn: () => hasSeekerGenesisToken(mainnetRpc, address),
    queryKey: ['has-seeker-genesis-token', address],
    staleTime: 60 * 60 * 1000,
  })
}

/** Verifica el dominio .skr primario de la wallet conectada. */
export function useGetPrimarySkrDomain(address: Address) {
  return useQuery({
    queryFn: () => getPrimarySkrDomain(mainnetRpc, address),
    queryKey: ['get-primary-skr-domain', address],
    // Primary names rarely change; don't hit the public mainnet RPC on every mount.
    staleTime: 60 * 60 * 1000,
  })
}

/** Insignia reutilizable: muestra "Seeker Verified — 0% Fee" solo si hay SGT. */
export function SeekerBadge({ address, style }: { address: Address; style?: StyleProp<TextStyle> }) {
  const { data: isSeekerVerified } = useHasSeekerGenesisToken(address)
  return isSeekerVerified ? <Text style={style}>{SEEKER_BADGE_LABEL}</Text> : null
}
