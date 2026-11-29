import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config";

let client: SupabaseClient | null = null;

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

export async function insertPact(row: NewPactRow): Promise<PactRow> {
  const { data, error } = await db().from("pacts").insert(row).select().single();
  if (error) throw new Error(`Supabase insertPact: ${error.message}`);
  return data as PactRow;
}

export async function getPactByCode(pactCode: string): Promise<PactRow> {
  const { data, error } = await db().from("pacts").select("*").eq("pact_code", pactCode).single();
  if (error || !data) throw new Error(`Pacto ${pactCode} no encontrado`);
  return data as PactRow;
}

export async function getPactById(id: string): Promise<PactRow> {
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
  const { data, error } = await db().from("pacts").update(patch).eq("pact_code", pactCode).select().single();
  if (error) throw new Error(`Supabase patchPactByCode: ${error.message}`);
  return data as PactRow;
}

/** Alias de compatibilidad para calledores que usaban el id texto anterior. */
export async function patchPact(pactCode: string, patch: Partial<PactRow>): Promise<PactRow> {
  return patchPactByCode(pactCode, patch);
}

export async function insertAuditLog(row: NewAuditLogRow): Promise<AuditLogRow> {
  const { data, error } = await db().from("audit_logs").insert(row).select().single();
  if (error) throw new Error(`Supabase insertAuditLog: ${error.message}`);
  return data as AuditLogRow;
}

export async function patchAuditLog(id: string, patch: Partial<AuditLogRow>): Promise<void> {
  const { error } = await db().from("audit_logs").update(patch).eq("id", id);
  if (error) throw new Error(`Supabase patchAuditLog: ${error.message}`);
}

export async function listAuditLogs(pactId: string): Promise<AuditLogRow[]> {
  const { data, error } = await db()
    .from("audit_logs")
    .select("*")
    .eq("pact_id", pactId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Supabase listAuditLogs: ${error.message}`);
  return (data ?? []) as AuditLogRow[];
}

export async function uploadSnapshot(pactCode: string, bytes: Buffer): Promise<string> {
  const path = `${pactCode}/${Date.now()}.json`;
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(path, bytes, { contentType: "application/json", upsert: false });
  if (error) throw new Error(`Supabase Storage: ${error.message}`);
  return path;
}

/** Foto tomada en el móvil: se guarda en Storage y se referencia desde el pacto. */
export async function uploadPhoto(pactCode: string, bytes: Buffer): Promise<string> {
  const path = `${pactCode}/photo-${Date.now()}.jpg`;
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Supabase Storage (foto): ${error.message}`);
  return path;
}

export async function downloadSnapshot(path: string): Promise<Buffer> {
  const { data, error } = await db().storage.from(config.supabaseBucket).download(path);
  if (error) throw new Error(`Supabase Storage download: ${error.message}`);
  return Buffer.from(await data.arrayBuffer());
}

export async function signedSnapshotUrl(path: string, expiresIn = 3600): Promise<string> {
  const { data, error } = await db().storage.from(config.supabaseBucket).createSignedUrl(path, expiresIn);
  if (error || !data) throw new Error(`Signed URL: ${error?.message ?? "sin URL"}`);
  return data.signedUrl;
}
