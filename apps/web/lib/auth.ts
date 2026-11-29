export type AccountRole = "company" | "freelancer";

export type KycProfile = {
  id: string;
  email: string;
  full_name: string;
  nationality: string;
  document_type: string;
  document_number: string;
  phone_e164: string;
  occupation: string;
  kyc_status: string;
  email_verified: boolean;
  account_status: string;
};

export type AuthSession = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  is_demo?: boolean;
  account_role: AccountRole;
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
  profile?: KycProfile | null;
};

export type SignUpPayload = {
  accountRole: AccountRole;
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

const STORAGE_KEY = "chaski_auth";
const AUTH_EVENT = "chaski-auth-changed";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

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
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = { message: text };
  }
  if (!res.ok) {
    const msg =
      data?.msg ||
      data?.error_description ||
      data?.error ||
      data?.message ||
      `Error ${res.status}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data as T;
}

export function getStoredAuth(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.access_token || !parsed?.user?.id) return null;
    return {
      ...parsed,
      account_role: parsed.account_role === "freelancer" ? "freelancer" : "company",
    };
  } catch {
    return null;
  }
}

export function saveStoredAuth(session: AuthSession | null) {
  if (typeof window === "undefined") return;
  if (session) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } else {
    window.localStorage.removeItem(STORAGE_KEY);
  }
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function subscribeAuthChange(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(AUTH_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(AUTH_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

async function reportSecurityEvent(
  eventType: "signup" | "login_success" | "login_failure" | "logout" | "kyc_submitted",
  options?: { accessToken?: string; email?: string },
) {
  await fetch(`${apiUrl}/api/auth/security-event`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(options?.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
    },
    body: JSON.stringify({ eventType, email: options?.email }),
  }).catch(() => undefined);
}

export async function fetchMyProfile(accessToken: string): Promise<{
  profile: KycProfile | null;
  accountRole?: AccountRole;
}> {
  try {
    const res = await fetch(`${apiUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return { profile: null };
    const data = (await res.json()) as {
      profile?: KycProfile | null;
      user?: { account_role?: AccountRole };
    };
    return {
      profile: data.profile ?? null,
      accountRole: data.user?.account_role,
    };
  } catch {
    return { profile: null };
  }
}

export async function signInWithPassword(
  email: string,
  password: string,
  preferredRole?: AccountRole,
): Promise<AuthSession> {
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ email, password }),
    });
    const session = await parseResponse<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
    }>(res);

    const me = await fetchMyProfile(session.access_token);
    const metaRole = session.user?.user_metadata?.account_role;
    const resolvedRole: AccountRole =
      me.accountRole ??
      (metaRole === "freelancer" || metaRole === "company" ? metaRole : undefined) ??
      preferredRole ??
      "company";

    const fullSession: AuthSession = {
      ...session,
      account_role: resolvedRole,
      profile: me.profile,
    };
    saveStoredAuth(fullSession);
    void reportSecurityEvent("login_success", { accessToken: session.access_token, email });
    return fullSession;
  } catch (err) {
    void reportSecurityEvent("login_failure", { email });
    throw err;
  }
}

export async function signUpWithKyc(payload: SignUpPayload): Promise<{ user: unknown; session: AuthSession | null }> {
  const meta = {
    account_role: payload.accountRole,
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
  const data = await parseResponse<Record<string, unknown>>(res);
  const accessToken = typeof data?.access_token === "string" ? data.access_token : null;
  let session: AuthSession | null = null;
  if (accessToken && data?.user) {
    const me = await fetchMyProfile(accessToken);
    session = {
      access_token: accessToken,
      refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
      account_role: payload.accountRole,
      user: data.user as { id: string; email?: string },
      profile: me.profile,
    };
    saveStoredAuth(session);
  }
  void reportSecurityEvent("signup", {
    accessToken: accessToken ?? undefined,
    email: payload.email.trim(),
  });
  return { user: data?.user ?? data, session };
}

/** Sesión rápida de evaluación para probar el flujo completo sin esperar confirmación de correo. */
export function loginAsDemoRole(role: AccountRole): AuthSession {
  const isCompany = role === "company";
  const session: AuthSession = {
    access_token: `demo-${role}-token`,
    is_demo: true,
    account_role: role,
    user: {
      id: isCompany ? "demo-company-001" : "demo-freelancer-001",
      email: isCompany ? "carlos@estudionorte.pe" : "lucia@diseno.pe",
    },
    profile: {
      id: isCompany ? "demo-company-001" : "demo-freelancer-001",
      email: isCompany ? "carlos@estudionorte.pe" : "lucia@diseno.pe",
      full_name: isCompany ? "Carlos Mendoza (Empresa Contratante)" : "Lucía Paredes (Freelancer)",
      nationality: "PE",
      document_type: "dni",
      document_number: isCompany ? "45891234" : "71234568",
      phone_e164: isCompany ? "+51999111222" : "+51988777666",
      occupation: isCompany ? "Director de Operaciones" : "Diseñadora Web Senior",
      kyc_status: "approved",
      email_verified: true,
      account_status: "active",
    },
  };
  saveStoredAuth(session);
  return session;
}

export async function signOut(): Promise<void> {
  const current = getStoredAuth();
  if (current?.access_token && !current.is_demo && supabaseUrl && supabaseAnonKey) {
    await fetch(`${supabaseUrl}/auth/v1/logout`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${current.access_token}`,
      },
    }).catch(() => undefined);
    void reportSecurityEvent("logout", { accessToken: current.access_token, email: current.user.email });
  }
  saveStoredAuth(null);
}

export function hasSupabasePublicConfig() {
  return Boolean(supabaseUrl && supabaseAnonKey);
}
