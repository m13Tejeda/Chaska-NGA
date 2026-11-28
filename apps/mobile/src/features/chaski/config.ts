const env = process.env

export const chaskiConfig = {
  apiUrl: (env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, ''),
  supabaseUrl: env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  pollarApiKey: env.EXPO_PUBLIC_POLLAR_API_KEY ?? '',
  pollarRedirect: env.EXPO_PUBLIC_POLLAR_OAUTH_REDIRECT ?? 'chaski://auth',
  payRecipient: env.EXPO_PUBLIC_SOLANA_PAY_RECIPIENT ?? '',
  programId: '6HpwuKiNVbDhnJEZt1qmrF2ZUw7qjP1FqyiAwhrKmLuE',
}

export const route = (path: string) => `${chaskiConfig.apiUrl}${path}`
