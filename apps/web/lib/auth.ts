export type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  user: { id: string; email?: string };
};

export type SignUpPayload = {
  email: string;
  password: string;
  fullName: string;
  dateOfBirth: string;
  nationality: string;
  documentType: string;
  documentNumber: string;
  documentCountry: string;
  phoneE164: string;
  addressLine1: string;
  addressCity: string;
  addressState: string;
  addressPostalCode: string;
  addressCountry: string;
  occupation: string;
  sourceOfFunds: string;
  pepDeclared: boolean;
  pepDetails: string;
  termsAccepted: boolean;
  privacyAccepted: boolean;
  captchaProvider: string;
  captchaToken: string;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

function headers() {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY");
  }
  return {
    apikey: supabaseAnonKey,
    "Content-Type": "application/json",
  };
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!res.ok) {
    const msg = data?.msg || data?.error_description || data?.error || data?.message || `Error ${res.status}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data as T;
}

export async function signInWithPassword(email: string, password: string): Promise<AuthSession> {
  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ email, password }),
  });
  return parseResponse<AuthSession>(res);
}

export async function signUpWithKyc(payload: SignUpPayload): Promise<{ user: any; session: AuthSession | null }> {
  const meta = {
    full_name: payload.fullName.trim(),
    date_of_birth: payload.dateOfBirth,
    nationality: payload.nationality.trim().toUpperCase(),
    document_type: payload.documentType,
    document_number: payload.documentNumber.trim(),
    document_country: payload.documentCountry.trim().toUpperCase(),
    phone_e164: payload.phoneE164.trim(),
    address_line1: payload.addressLine1.trim(),
    address_city: payload.addressCity.trim(),
    address_state: payload.addressState.trim() || null,
    address_postal_code: payload.addressPostalCode.trim() || null,
    address_country: payload.addressCountry.trim().toUpperCase(),
    occupation: payload.occupation.trim(),
    source_of_funds: payload.sourceOfFunds,
    pep_declared: payload.pepDeclared,
    pep_details: payload.pepDetails.trim() || null,
    terms_accepted_at: new Date().toISOString(),
    privacy_accepted_at: new Date().toISOString(),
    captcha_provider: payload.captchaProvider,
    captcha_verified_at: new Date().toISOString(),
  };
  const res = await fetch(`${supabaseUrl}/auth/v1/signup`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email: payload.email.trim(),
      password: payload.password,
      data: meta,
    }),
  });
  const data = await parseResponse<any>(res);
  return { user: data?.user ?? data, session: data?.access_token ? data as AuthSession : null };
}

export function hasSupabasePublicConfig() {
  return Boolean(supabaseUrl && supabaseAnonKey);
}
