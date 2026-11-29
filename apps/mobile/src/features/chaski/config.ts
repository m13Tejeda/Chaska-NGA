const env = process.env

export const chaskiConfig = {
  apiUrl: (env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, ''),
  supabaseUrl: env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  pollarApiKey: env.EXPO_PUBLIC_POLLAR_API_KEY ?? '',
  pollarRedirect: env.EXPO_PUBLIC_POLLAR_OAUTH_REDIRECT ?? 'chaski://auth',
  payRecipient: env.EXPO_PUBLIC_SOLANA_PAY_RECIPIENT ?? '',
  programId: env.EXPO_PUBLIC_PROGRAM_ID ?? 'Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a',
  usdcMint: env.EXPO_PUBLIC_USDC_DEVNET_MINT ?? '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
}

export const route = (path: string) => `${chaskiConfig.apiUrl}${path}`
