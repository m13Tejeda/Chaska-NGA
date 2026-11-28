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

export interface PactRow {
  id: string;
  pda: string;
  creator: string;
  worker: string;
  verifier_agent: string;
  mint: string;
  amount: string;
  deadline: string;
  criteria: string;
  criteria_hash: string;
  evidence_hash: string | null;
  status: "pending" | "released" | "refunded" | "rejected";
  audit_verdict: "approved" | "rejected" | null;
  transcript: string | null;
  source_url: string | null;
  signature: string | null;
}

export async function insertPact(row: Record<string, unknown>): Promise<PactRow> {
  const { data, error } = await db().from("pacts").insert(row).select().single();
  if (error) throw new Error(`Supabase insertPact: ${error.message}`);
  return data as PactRow;
}

export async function getPact(id: string): Promise<PactRow> {
  const { data, error } = await db().from("pacts").select("*").eq("id", id).single();
  if (error || !data) throw new Error(`Pacto ${id} no encontrado`);
  return data as PactRow;
}

export async function patchPact(id: string, patch: Partial<PactRow>): Promise<PactRow> {
  const { data, error } = await db().from("pacts").update(patch).eq("id", id).select().single();
  if (error) throw new Error(`Supabase patchPact: ${error.message}`);
  return data as PactRow;
}

export async function uploadSnapshot(pactId: string, bytes: Buffer): Promise<string> {
  const path = `${pactId}/${Date.now()}.json`;
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(path, bytes, { contentType: "application/json", upsert: false });
  if (error) throw new Error(`Supabase Storage: ${error.message}`);
  return path;
}

/** Foto tomada en el móvil: se guarda en Storage y se referencia desde audit_events. */
export async function uploadPhoto(pactId: string, bytes: Buffer): Promise<string> {
  const path = `${pactId}/photo-${Date.now()}.jpg`;
  const { error } = await db().storage
    .from(config.supabaseBucket)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Supabase Storage (foto): ${error.message}`);
  return path;
}

export async function signedSnapshotUrl(path: string, expiresIn = 3600): Promise<string> {
  const { data, error } = await db().storage.from(config.supabaseBucket).createSignedUrl(path, expiresIn);
  if (error || !data) throw new Error(`Signed URL: ${error?.message ?? "sin URL"}`);
  return data.signedUrl;
}

export async function insertEvidence(row: {
  pact_id: string;
  source_url: string;
  snapshot_path: string;
  snapshot_sha256: string;
  verdict: "approved" | "rejected";
  confidence: number;
  rationale: string;
  injected: boolean;
}): Promise<void> {
  const { error } = await db().from("evidence").insert(row);
  if (error) throw new Error(`Supabase insertEvidence: ${error.message}`);
}

export async function insertAuditEvent(pactId: string, eventType: string, payload: unknown, signature?: string): Promise<void> {
  const { error } = await db().from("audit_events").insert({
    pact_id: pactId,
    event_type: eventType,
    payload,
    signature: signature ?? null,
  });
  if (error) throw new Error(`Supabase insertAuditEvent: ${error.message}`);
}

export async function listEvidence(pactId: string): Promise<Record<string, unknown>[]> {
  const { data, error } = await db()
    .from("evidence")
    .select("*")
    .eq("pact_id", pactId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Supabase listEvidence: ${error.message}`);
  return (data ?? []) as Record<string, unknown>[];
}
