import crypto from "crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config";

let client: SupabaseClient | null = null;

export function useMemoryStore(): boolean {
  return process.env.CHASKI_DEMO_MODE === "local" && (!config.supabaseUrl || !config.supabaseServiceRoleKey);
}

/** Service role: nunca se expone al cliente (solo en el servidor). */
export function db(): SupabaseClient {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY");
  }
  if (!client) {
    client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export type AuthProvider = "mwa" | "pollar";
export type VerificationType = "web_url" | "pdf_doc" | "mobile_photo_gps";

/** Columnas exactas de public.pacts (numeric/timestamptz llegan como string). */
export interface PactRow {
  id: string;
  pact_code: string;
  pda_address: string;
  tx_signature: string | null;
  creator_wallet: string;
  worker_wallet: string;
  auth_provider: AuthProvider;
  title: string;
  target_url: string;
  verification_type: VerificationType;
  criteria_json: Record<string, unknown>;
  criteria_hash: string;
  amount_usdc: string;
  deadline: string;
  status: string;
  created_at: string;
}

/** Columnas exactas de public.audit_logs. */
export interface AuditLogRow {
  id: string;
  pact_id: string | null;
  evidence_hash: string;
  snapshot_storage_path: string | null;
  approved: boolean;
  reasoning: string | null;
  missing_items: string[];
  prompt_injection_detected: boolean;
  solana_tx_signature: string | null;
  audio_url: string | null;
  created_at: string;
}

export type NewPactRow = Omit<PactRow, "id" | "created_at" | "status" | "tx_signature"> & {
  status?: string;
  tx_signature?: string | null;
};

export type NewAuditLogRow = Pick<AuditLogRow, "evidence_hash" | "approved"> &
  Partial<Omit<AuditLogRow, "id" | "created_at" | "evidence_hash" | "approved">>;

// Almacén local determinista cuando se ejecuta `CHASKI_DEMO_MODE=local` sin credenciales de nube.
const memPacts = new Map<string, PactRow>();
const memLogs = new Map<string, AuditLogRow[]>();
const memBlobs = new Map<string, { bytes: Buffer; contentType: string }>();

export function getLocalBlob(storagePath: string): { bytes: Buffer; contentType: string } | null {
  return memBlobs.get(storagePath) ?? null;
}

export async function insertPact(row: NewPactRow): Promise<PactRow> {
  if (useMemoryStore()) {
    const created: PactRow = {
      id: crypto.randomUUID(),
      pact_code: row.pact_code,
      pda_address: row.pda_address,
      tx_signature: row.tx_signature ?? null,
      creator_wallet: row.creator_wallet,
      worker_wallet: row.worker_wallet,
      auth_provider: row.auth_provider,
      title: row.title,
      target_url: row.target_url,
      verification_type: row.verification_type,
      criteria_json: row.criteria_json,
      criteria_hash: row.criteria_hash,
      amount_usdc: row.amount_usdc,
      deadline: row.deadline,
      status: row.status ?? "funded",
      created_at: new Date().toISOString(),
    };
    memPacts.set(created.pact_code, created);
    return created;
  }

  const { data, error } = await db().from("pacts").upsert(row, { onConflict: "pact_code" }).select().single();
  if (error) throw new Error(`Supabase insertPact: ${error.message}`);
  return data as PactRow;
}

export async function listRecentPacts(limit = 12): Promise<PactRow[]> {
  if (useMemoryStore()) {
    return Array.from(memPacts.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }
  const { data, error } = await db()
    .from("pacts")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase listRecentPacts: ${error.message}`);
  return (data ?? []) as PactRow[];
}

export async function getPactByCode(pactCode: string): Promise<PactRow> {
  if (useMemoryStore()) {
    const found = memPacts.get(pactCode);
    if (!found) throw new Error(`Pacto ${pactCode} no encontrado`);
    return found;
  }
  const { data, error } = await db().from("pacts").select("*").eq("pact_code", pactCode).single();
  if (error || !data) throw new Error(`Pacto ${pactCode} no encontrado`);
  return data as PactRow;
}

export async function getPactById(id: string): Promise<PactRow> {
  if (useMemoryStore()) {
    for (const pact of memPacts.values()) {
      if (pact.id === id) return pact;
    }
    throw new Error(`Pacto ${id} no encontrado`);
  }
  const { data, error } = await db().from("pacts").select("*").eq("id", id).single();
  if (error || !data) throw new Error(`Pacto ${id} no encontrado`);
  return data as PactRow;
}

/** Acepta el pact_code público y, por compatibilidad, el uuid interno. */
export async function getPact(codeOrId: string): Promise<PactRow> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(codeOrId);
  return uuid ? getPactById(codeOrId) : getPactByCode(codeOrId);
}

export async function patchPactByCode(pactCode: string, patch: Partial<PactRow>): Promise<PactRow> {
  if (useMemoryStore()) {
    const existing = await getPactByCode(pactCode);
    const updated: PactRow = { ...existing, ...patch };
    memPacts.set(pactCode, updated);
    return updated;
  }
  const { data, error } = await db().from("pacts").update(patch).eq("pact_code", pactCode).select().single();
  if (error) throw new Error(`Supabase patchPactByCode: ${error.message}`);
  return data as PactRow;
}

/** Alias de compatibilidad para llamadores que usaban el id texto anterior. */
export async function patchPact(pactCode: string, patch: Partial<PactRow>): Promise<PactRow> {
  return patchPactByCode(pactCode, patch);
}

export async function insertAuditLog(row: NewAuditLogRow): Promise<AuditLogRow> {
  if (useMemoryStore()) {
    const created: AuditLogRow = {
      id: crypto.randomUUID(),
      pact_id: row.pact_id ?? null,
      evidence_hash: row.evidence_hash,
      snapshot_storage_path: row.snapshot_storage_path ?? null,
      approved: row.approved,
      reasoning: row.reasoning ?? null,
      missing_items: row.missing_items ?? [],
      prompt_injection_detected: row.prompt_injection_detected ?? false,
      solana_tx_signature: row.solana_tx_signature ?? null,
      audio_url: row.audio_url ?? null,
      created_at: new Date().toISOString(),
    };
    if (created.pact_id) {
      const list = memLogs.get(created.pact_id) ?? [];
      list.unshift(created);
      memLogs.set(created.pact_id, list);
    }
    return created;
  }
  const { data, error } = await db().from("audit_logs").insert(row).select().single();
  if (error) throw new Error(`Supabase insertAuditLog: ${error.message}`);
  return data as AuditLogRow;
}

export async function patchAuditLog(id: string, patch: Partial<AuditLogRow>): Promise<void> {
  if (useMemoryStore()) {
    for (const list of memLogs.values()) {
      const target = list.find((item) => item.id === id);
      if (target) Object.assign(target, patch);
    }
    return;
  }
  const { error } = await db().from("audit_logs").update(patch).eq("id", id);
  if (error) throw new Error(`Supabase patchAuditLog: ${error.message}`);
}

export async function listAuditLogs(pactId: string): Promise<AuditLogRow[]> {
  if (useMemoryStore()) {
    return memLogs.get(pactId) ?? [];
  }
  const { data, error } = await db()
    .from("audit_logs")
    .select("*")
    .eq("pact_id", pactId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Supabase listAuditLogs: ${error.message}`);
  return (data ?? []) as AuditLogRow[];
}

export async function uploadSnapshot(pactCode: string, bytes: Buffer): Promise<string> {
  const storagePath = `${pactCode}/${Date.now()}.json`;
  if (useMemoryStore()) {
    memBlobs.set(storagePath, { bytes: Buffer.from(bytes), contentType: "application/json" });
    return storagePath;
  }
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(storagePath, bytes, { contentType: "application/json", upsert: false });
  if (error) throw new Error(`Supabase Storage: ${error.message}`);
  return storagePath;
}

/** Foto tomada en el móvil: se guarda en Storage y se referencia desde el pacto. */
export async function uploadPhoto(pactCode: string, bytes: Buffer): Promise<string> {
  const storagePath = `${pactCode}/photo-${Date.now()}.jpg`;
  if (useMemoryStore()) {
    memBlobs.set(storagePath, { bytes: Buffer.from(bytes), contentType: "image/jpeg" });
    return storagePath;
  }
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(storagePath, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Supabase Storage (foto): ${error.message}`);
  return storagePath;
}

export async function downloadSnapshot(storagePath: string): Promise<Buffer> {
  if (useMemoryStore()) {
    const blob = memBlobs.get(storagePath);
    if (!blob) throw new Error(`Snapshot local ${storagePath} no encontrado`);
    return blob.bytes;
  }
  const { data, error } = await db().storage.from(config.supabaseBucket).download(storagePath);
  if (error) throw new Error(`Supabase Storage download: ${error.message}`);
  return Buffer.from(await data.arrayBuffer());
}

export async function signedSnapshotUrl(storagePath: string, expiresIn = 3600): Promise<string> {
  if (useMemoryStore()) {
    return `${config.apiPublicUrl}/local-storage/${encodeURIComponent(storagePath)}`;
  }
  const { data, error } = await db().storage.from(config.supabaseBucket).createSignedUrl(storagePath, expiresIn);
  if (error || !data) throw new Error(`Signed URL: ${error?.message ?? "sin URL"}`);
  return data.signedUrl;
}

export interface ProfileRow {
  id: string;
  email: string;
  full_name: string;
  date_of_birth: string;
  nationality: string;
  document_type: string;
  document_number: string;
  document_country: string;
  phone_e164: string;
  address_line1: string;
  address_city: string;
  address_country: string;
  occupation: string;
  source_of_funds: string;
  pep_declared: boolean;
  email_verified: boolean;
  phone_verified: boolean;
  identity_verified: boolean;
  kyc_status: string;
  risk_score: number;
  account_status: string;
  last_login_at: string | null;
  created_at: string;
}

export async function getUserFromAccessToken(
  accessToken: string,
): Promise<{ id: string; email?: string; user_metadata?: Record<string, unknown> } | null> {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) return null;
  const { data, error } = await db().auth.getUser(accessToken);
  if (error || !data?.user) return null;
  return {
    id: data.user.id,
    email: data.user.email,
    user_metadata: (data.user.user_metadata ?? {}) as Record<string, unknown>,
  };
}

export async function getProfileByUserId(userId: string): Promise<ProfileRow | null> {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) return null;
  const { data, error } = await db().from("profiles").select("*").eq("id", userId).single();
  if (error || !data) return null;
  return data as ProfileRow;
}

export async function recordAuthSecurityEvent(input: {
  userId?: string | null;
  email?: string | null;
  eventType: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) return;
  await db().from("auth_security_events").insert({
    user_id: input.userId ?? null,
    email: input.email ?? null,
    event_type: input.eventType,
    ip_address: input.ipAddress ?? null,
    user_agent: input.userAgent ?? null,
    metadata: input.metadata ?? {},
  });
  if (input.eventType === "login_success" && input.userId) {
    await db()
      .from("profiles")
      .update({
        last_login_at: new Date().toISOString(),
        last_login_ip: input.ipAddress ?? null,
        failed_login_attempts: 0,
      })
      .eq("id", input.userId);
  }
}
