import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { config, log, redact } from "./config";
import { canonicalJson, evidenceDigest, hashCriteria, sha256Hex } from "./lib/hash";
import {
  PromptInjectionError,
  assertEvidenceUrl,
  detectPromptInjection,
  scrapeSnapshot,
} from "./lib/firecrawl";
import {
  evaluateFieldEvidence,
  evaluatePactEvidence,
  parsePactFromText,
  verdictSpeech,
  type PactVerdict,
} from "./lib/ai";
import { getAgentSignedUrl, synthesizeSpanish, transcribeAudio } from "./lib/elevenlabs";
import {
  downloadSnapshot,
  getLocalBlob,
  getPact,
  getProfileByUserId,
  getUserFromAccessToken,
  insertAuditLog,
  insertPact,
  listAuditLogs,
  listRecentPacts,
  patchAuditLog,
  patchPactByCode,
  recordAuthSecurityEvent,
  signedSnapshotUrl,
  uploadPhoto,
  uploadSnapshot,
  useMemoryStore,
  type AuditLogRow,
  type PactRow,
} from "./lib/supabase";
import {
  assertChainReady,
  fetchPactOnChain,
  isLocalDemoMode,
  prepareCreatePact,
  prepareMarkDisputed,
  prepareRefund,
  recordAudit,
  snapshotEvidenceHash,
  submitSignedTransaction,
} from "./lib/solana";

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const app = express();

// CORS habilitado para Visor Público (apps/web) y cliente móvil Expo.
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

// 12 MB para soportar fotos georreferenciadas en base64 desde cámara nativa móvil.
app.use(express.json({ limit: "12mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("audio/") && !file.mimetype.startsWith("video/")) {
      cb(new HttpError(400, "El archivo debe ser audio o video"));
      return;
    }
    cb(null, true);
  },
});

type Handler = (req: Request, res: Response) => Promise<void>;
const asyncRoute = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(handler(req, res)).catch(next);
};

function requireEnv(names: string[]): void {
  if (isLocalDemoMode()) return;
  const missing = names.filter((name) => !String(process.env[name] ?? "").trim());
  if (missing.length) throw new HttpError(503, `Configuración faltante: ${missing.join(", ")}`);
}

/** Para pact_code (o uuid) en lecturas; el id on-chain sigue limitado a 32 bytes. */
function validLookupId(id: string): string {
  const value = String(id ?? "").trim();
  if (!value || value.length > 200) throw new HttpError(400, "pactId debe tener 1..200 caracteres");
  return value;
}

function validPactId(id: string): string {
  if (!id || Buffer.byteLength(id, "utf8") > 32) throw new HttpError(400, "pactId debe tener 1..32 bytes");
  return id;
}

function criteriaObject(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return { description: raw.slice(0, 4000) };
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}

function checklistFrom(criteria: Record<string, unknown>): string[] {
  if (Array.isArray(criteria.checklist)) {
    return criteria.checklist
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, 20);
  }
  if (typeof criteria.description === "string" && criteria.description.trim()) {
    return criteria.description
      .split(/[;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

function deadlineIso(value: unknown): string {
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && numeric > 0
    ? new Date(numeric * 1000)
    : new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) throw new HttpError(400, "deadline debe ser un timestamp Unix o ISO válido");
  return date.toISOString();
}

/** Legacy evidence view derivada de audit_logs (móvil/web siguen leyendo `evidence`). */
function legacyEvidence(pact: PactRow, logRow: AuditLogRow): Record<string, unknown> {
  return {
    id: logRow.id,
    source_url: pact.target_url,
    snapshot_sha256: logRow.evidence_hash,
    verdict: logRow.approved === true ? "approved" : "rejected",
    confidence: logRow.approved === true ? 1 : 0,
    rationale: logRow.reasoning,
    missing_items: logRow.missing_items,
    injected: logRow.prompt_injection_detected === true,
    solana_tx_signature: logRow.solana_tx_signature,
    created_at: logRow.created_at,
  };
}

/** Enriquecimiento retrocompatible de PactRow para que PactView.tsx, apps/mobile y clientes nuevos reciban el 100% de campos. */
function presentPact(pact: PactRow, auditLogs: AuditLogRow[] = []): Record<string, unknown> {
  const latest = auditLogs[0];
  return {
    ...pact,
    uuid: pact.id,
    id: pact.pact_code,
    pda: pact.pda_address,
    amount: `${pact.amount_usdc} USDC`,
    signature: latest?.solana_tx_signature ?? pact.tx_signature,
    source_url: pact.target_url,
    evidence_hash: latest?.evidence_hash ?? null,
    audit_verdict: latest ? (latest.approved ? "approved" : "rejected") : null,
    criteria: JSON.stringify(pact.criteria_json),
  };
}

interface VerifyResponse {
  approved: boolean;
  reasoning: string;
  missing_items: string[];
  evidenceHash: string;
  solanaTx: string;
  audioBase64?: string;
}

interface VerifyOutcome {
  response: VerifyResponse;
  internal: {
    pact: PactRow;
    verdict: PactVerdict;
    injectionMatches: string[];
    snapshotPath: string;
  };
}

/** Contrato exacto de /api/pacts/verify (audioBase64 solo si se generó). */
export function buildVerifyResponse(input: {
  approved: boolean;
  reasoning: string;
  missing_items: string[];
  evidenceHash: string;
  solanaTx: string;
  audioBase64?: string;
}): VerifyResponse {
  return {
    approved: input.approved,
    reasoning: input.reasoning,
    missing_items: input.missing_items,
    evidenceHash: input.evidenceHash,
    solanaTx: input.solanaTx,
    ...(input.audioBase64 ? { audioBase64: input.audioBase64 } : {}),
  };
}

/** El alias /pacts/:id/audit añade campos legacy sin alterar el contrato nuevo. */
export function buildLegacyAuditResponse(
  response: VerifyResponse,
  ctx: { snapshotPath: string; injected: boolean; model: string },
): Record<string, unknown> {
  return {
    ...response,
    verdict: response.approved ? "approved" : "rejected",
    confidence: response.approved ? 1 : 0,
    rationale: response.reasoning,
    snapshotPath: ctx.snapshotPath,
    signature: response.solanaTx,
    injected: ctx.injected,
    model: ctx.model,
  };
}

/**
 * Pipeline completo: Firecrawl → envelope no confiable → Gemini Structured Outputs
 * → hash canónico (markdown + veredicto) → Storage/Supabase → firma del verifier
 * → TTS opcional en español.
 */
async function verifyPact(
  pactCode: string,
  options: { overrideUrl?: string; speak?: boolean },
): Promise<VerifyOutcome> {
  requireEnv(["FIRECRAWL_API_KEY", "GEMINI_API_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const pact = await getPact(pactCode);
  const rawUrl = String(options.overrideUrl ?? pact.target_url ?? "");
  if (!rawUrl) throw new HttpError(400, "Falta 'overrideUrl' y el pacto no tiene 'target_url'");
  let sourceUrl: string;
  try {
    sourceUrl = assertEvidenceUrl(rawUrl);
  } catch (error) {
    throw new HttpError(400, `URL de evidencia inválida: ${redact(String(error)).slice(0, 200)}`);
  }

  let markdown = "";
  let injectionMatches: string[] = [];
  try {
    const snapshot = await scrapeSnapshot(sourceUrl);
    markdown = snapshot.markdown;
    injectionMatches = snapshot.injectionMatches;
  } catch (error) {
    if (!(error instanceof PromptInjectionError)) throw error;
    log("warn", "Firecrawl bloqueó la página por prompt injection; se fuerza rechazo");
  }

  const modelVerdict = await evaluatePactEvidence({
    checklist: checklistFrom(criteriaObject(pact.criteria_json)),
    markdown,
    sourceUrl,
  });
  const localInjection = detectPromptInjection(markdown);
  const promptInjectionDetected =
    injectionMatches.length > 0 || localInjection.injected || modelVerdict.prompt_injection_detected;
  const verdict: PactVerdict = {
    ...modelVerdict,
    approved: modelVerdict.approved && !promptInjectionDetected,
    prompt_injection_detected: promptInjectionDetected,
    reasoning: promptInjectionDetected && !modelVerdict.prompt_injection_detected
      ? `Se detectó un intento de manipulación (prompt injection). ${modelVerdict.reasoning}`
      : modelVerdict.reasoning,
  };

  // El veredicto entra en el hash: cambiar la decisión invalida el anclaje on-chain.
  const evidenceHash = evidenceDigest(markdown, verdict);
  const snapshotBytes = Buffer.from(canonicalJson({ markdown, verdict }), "utf8");
  const snapshotPath = await uploadSnapshot(pact.pact_code, snapshotBytes);

  const auditRow = await insertAuditLog({
    pact_id: pact.id,
    evidence_hash: evidenceHash,
    snapshot_storage_path: snapshotPath,
    approved: verdict.approved,
    reasoning: verdict.reasoning,
    missing_items: verdict.missing_items,
    prompt_injection_detected: promptInjectionDetected,
    solana_tx_signature: null,
    audio_url: null,
  });

  let solanaTx: string;
  try {
    solanaTx = await recordAudit(pact.pda_address, evidenceHash, verdict.approved, {
      pactId: pact.pact_code,
      creator: pact.creator_wallet,
      worker: pact.worker_wallet,
      amount: String(Math.round(Number(pact.amount_usdc) * 1_000_000)),
      criteriaHash: pact.criteria_hash,
    });
  } catch (error) {
    throw new HttpError(
      502,
      `La auditoría terminó pero la cadena falló: ${redact(String(error)).slice(0, 240)}`,
    );
  }
  await patchAuditLog(auditRow.id, { solana_tx_signature: solanaTx }).catch((error) =>
    log("warn", "No se pudo actualizar solana_tx_signature", { message: redact(String(error)) }),
  );
  await patchPactByCode(pact.pact_code, {
    tx_signature: solanaTx,
    status: verdict.approved ? "released" : "rejected",
  }).catch((error) => log("warn", "No se pudo actualizar el pacto", { message: redact(String(error)) }));

  let audioBase64: string | undefined;
  if (options.speak && config.elevenLabsApiKey) {
    try {
      audioBase64 = (await synthesizeSpanish(verdictSpeech(verdict, pact.pact_code))).toString("base64");
    } catch (error) {
      log("warn", "TTS no disponible; se omite audioBase64", { message: redact(String(error)) });
    }
  }

  const response = buildVerifyResponse({
    approved: verdict.approved,
    reasoning: verdict.reasoning,
    missing_items: verdict.missing_items,
    evidenceHash,
    solanaTx,
    audioBase64,
  });
  return { response, internal: { pact, verdict, injectionMatches, snapshotPath } };
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "chaski-api",
    mode: isLocalDemoMode() ? "local-demo" : "devnet-live",
    cluster: process.env.SOLANA_CLUSTER ?? "devnet",
    programId: config.programId ? "configurado" : "default-devnet",
    storage: useMemoryStore() ? "memory" : "supabase",
    secrets: {
      firecrawl: Boolean(config.firecrawlApiKey),
      elevenlabs: Boolean(config.elevenLabsApiKey),
      gemini: Boolean(process.env.GEMINI_API_KEY || config.geminiApiKey),
      supabase: Boolean(config.supabaseUrl && config.supabaseServiceRoleKey),
    },
  });
});

// Descarga directa de snapshots cuando se opera en CHASKI_DEMO_MODE=local sin Supabase Storage externo.
app.get("/local-storage/:encodedPath", (req, res) => {
  const storagePath = decodeURIComponent(req.params.encodedPath);
  const blob = getLocalBlob(storagePath);
  if (!blob) {
    res.status(404).json({ error: "Snapshot local no encontrado" });
    return;
  }
  res.type(blob.contentType).send(blob.bytes);
});

// --- Voz (ElevenLabs + Gemini Structured Outputs) -----------------------------
app.post("/api/voice/parse-pact", upload.single("audio"), asyncRoute(async (req, res) => {
  let text = "";
  if (req.file) {
    requireEnv(["ELEVENLABS_API_KEY"]);
    text = await transcribeAudio(req.file.buffer, req.file.originalname, req.file.mimetype);
  } else {
    text = String(req.body?.text ?? "").trim();
  }
  if (!text) throw new HttpError(400, "Falta el archivo 'audio' o el campo 'text'");
  requireEnv(["GEMINI_API_KEY"]);
  const parsed = await parsePactFromText(text);
  res.json({ ...parsed, transcript: text });
}));

app.post("/voice/transcribe", upload.single("audio"), asyncRoute(async (req, res) => {
  requireEnv(["ELEVENLABS_API_KEY"]);
  if (!req.file) throw new HttpError(400, "Falta el archivo 'audio'");
  const text = await transcribeAudio(req.file.buffer, req.file.originalname, req.file.mimetype);
  res.json({ text, language: config.elevenLabsSttLanguage, model: config.elevenLabsSttModel });
}));

app.get("/voice/speak", asyncRoute(async (req, res) => {
  requireEnv(["ELEVENLABS_API_KEY"]);
  const text = String(req.query?.text ?? "");
  if (!text.trim()) throw new HttpError(400, "Falta 'text'");
  const audio = await synthesizeSpanish(text);
  res.type("audio/mpeg").send(audio);
}));

app.post("/voice/speak", asyncRoute(async (req, res) => {
  requireEnv(["ELEVENLABS_API_KEY"]);
  const text = String(req.body?.text ?? "");
  if (!text.trim()) throw new HttpError(400, "Falta 'text'");
  const audio = await synthesizeSpanish(text);
  res.type("audio/mpeg").send(audio);
}));

app.get("/voice/agent-url", asyncRoute(async (_req, res) => {
  const signedUrl = await getAgentSignedUrl();
  res.json({ signedUrl });
}));

// --- Autenticación y Perfil KYC (Supabase Auth + public.profiles) ----------
app.get("/api/auth/me", asyncRoute(async (req, res) => {
  const authHeader = String(req.headers.authorization ?? "");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Falta token de sesión Bearer");
  const user = await getUserFromAccessToken(token);
  if (!user) throw new HttpError(401, "Sesión inválida o expirada");
  const profile = await getProfileByUserId(user.id);
  const rawRole = user.user_metadata?.account_role;
  const account_role = rawRole === "freelancer" ? "freelancer" : "company";
  res.json({ user: { id: user.id, email: user.email, account_role }, profile });
}));

app.post("/api/auth/security-event", asyncRoute(async (req, res) => {
  const authHeader = String(req.headers.authorization ?? "");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const user = token ? await getUserFromAccessToken(token) : null;
  const eventType = String(req.body?.eventType ?? "").trim();
  const allowedEvents = new Set([
    "signup",
    "login_success",
    "login_failure",
    "logout",
    "kyc_submitted",
  ]);
  if (!allowedEvents.has(eventType)) throw new HttpError(400, "Tipo de evento inválido");
  const ipRaw = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
  const ipAddress = ipRaw && /^[0-9a-fA-F:.]+$/.test(ipRaw) ? ipRaw : null;
  await recordAuthSecurityEvent({
    userId: user?.id ?? null,
    email: user?.email ?? (typeof req.body?.email === "string" ? req.body.email.slice(0, 200) : null),
    eventType,
    ipAddress,
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null,
    metadata: typeof req.body?.metadata === "object" && req.body.metadata ? req.body.metadata : {},
  }).catch((error) => log("warn", "No se pudo registrar evento de seguridad", { message: redact(String(error)) }));
  res.json({ ok: true });
}));

// --- Pactos ----------------------------------------------------------------
app.get("/api/pacts", asyncRoute(async (_req, res) => {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const rows = await listRecentPacts(15);
  const items = await Promise.all(
    rows.map(async (row) => {
      const logs = await listAuditLogs(row.id).catch(() => []);
      return presentPact(row, logs);
    }),
  );
  res.json({ pacts: items });
}));

app.post("/pacts/prepare", asyncRoute(async (req, res) => {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const body = req.body ?? {};
  const pactId = validPactId(String(body.pactId ?? ""));
  const amount = Number(body.amount);
  const deadline = Number(body.deadline);
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, "amount debe ser un entero positivo");
  if (!Number.isInteger(deadline) || deadline <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(400, "deadline debe ser un timestamp Unix futuro");
  }
  if (!body.criteria) throw new HttpError(400, "Falta 'criteria'");
  for (const field of ["creator", "worker", "mint"]) {
    if (!body[field]) throw new HttpError(400, `Falta '${field}'`);
  }
  if (String(body.creator) === String(body.worker)) {
    throw new HttpError(400, "El beneficiario (worker) debe ser distinto de la wallet creadora");
  }

  const criteria = criteriaObject(body.criteria);
  const criteriaHash = hashCriteria(criteria);
  const authProvider = body.authProvider === "pollar" ? "pollar" : "mwa";
  const verificationType = ["web_url", "pdf_doc", "mobile_photo_gps"].includes(String(body.verificationType))
    ? String(body.verificationType) as "web_url" | "pdf_doc" | "mobile_photo_gps"
    : "web_url";
  const amountUsdc = body.amountUsdc === undefined ? amount / 1_000_000 : Number(body.amountUsdc);
  if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) throw new HttpError(400, "amountUsdc debe ser positivo");

  const prepared = await prepareCreatePact({
    pactId,
    creator: body.creator,
    worker: body.worker,
    mint: body.mint,
    amount,
    deadline,
    criteriaHash,
  });
  await insertPact({
    pact_code: pactId,
    pda_address: prepared.pda,
    creator_wallet: body.creator,
    worker_wallet: body.worker,
    auth_provider: authProvider,
    title: String(body.title ?? criteria.title ?? `Pacto ${pactId}`).slice(0, 500),
    target_url: String(body.targetUrl ?? body.sourceUrl ?? ""),
    verification_type: verificationType,
    criteria_json: criteria,
    criteria_hash: criteriaHash,
    amount_usdc: String(amountUsdc),
    deadline: deadlineIso(body.deadline),
    status: "funded",
  });
  res.json({ ...prepared, pactId, criteriaHash });
}));

app.post("/pacts/submit", asyncRoute(async (req, res) => {
  const signed = String(req.body?.signedTransaction ?? "");
  if (!signed) throw new HttpError(400, "Falta 'signedTransaction'");
  const pactId = validPactId(String(req.body?.pactId ?? ""));
  const existing = await getPact(pactId).catch(() => null);
  const signature = await submitSignedTransaction(signed, existing?.pda_address);
  await patchPactByCode(pactId, { tx_signature: signature, status: "funded" }).catch(() => undefined);
  res.json({ signature });
}));

app.get("/pacts/:id", asyncRoute(async (req, res) => {
  const pact = await getPact(validLookupId(req.params.id));
  const auditLogs = await listAuditLogs(pact.id);
  let snapshotUrl: string | null = null;
  const latestWithSnapshot = auditLogs.find((row) => row.snapshot_storage_path);
  if (latestWithSnapshot?.snapshot_storage_path) {
    snapshotUrl = await signedSnapshotUrl(latestWithSnapshot.snapshot_storage_path).catch(() => null);
  }
  res.json({
    pact: presentPact(pact, auditLogs),
    audit_logs: auditLogs,
    snapshotUrl,
    evidence: auditLogs.map((row) => legacyEvidence(pact, row)),
  });
}));

/** Contrato nuevo: respuesta exacta { approved, reasoning, missing_items, evidenceHash, solanaTx, audioBase64? }. */
app.post("/api/pacts/verify", asyncRoute(async (req, res) => {
  const pactId = validLookupId(String(req.body?.pactId ?? req.body?.id ?? ""));
  const overrideUrl = req.body?.overrideUrl === undefined ? undefined : String(req.body.overrideUrl);
  const { response } = await verifyPact(pactId, { overrideUrl, speak: true });
  res.json(response);
}));

/** Alias antiguo: misma lógica, con campos legacy añadidos para móvil/web. */
app.post("/pacts/:id/audit", asyncRoute(async (req, res) => {
  const pactId = validLookupId(req.params.id);
  const sourceUrl = req.body?.sourceUrl === undefined ? undefined : String(req.body.sourceUrl);
  const { response, internal } = await verifyPact(pactId, {
    overrideUrl: sourceUrl,
    speak: req.body?.speak === true,
  });
  res.json(buildLegacyAuditResponse(response, {
    snapshotPath: internal.snapshotPath,
    injected: internal.verdict.prompt_injection_detected,
    model: config.geminiModel,
  }));
}));

/** Estado on-chain + validación del hash del snapshot almacenado. */
app.get("/api/pacts/:id/onchain", asyncRoute(async (req, res) => {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  try {
    assertChainReady();
  } catch (error) {
    throw new HttpError(503, `Verificación on-chain no disponible: ${redact(String(error)).slice(0, 240)}`);
  }
  const pact = await getPact(validLookupId(req.params.id));
  const auditLogs = await listAuditLogs(pact.id);
  const latestWithSnapshot = auditLogs.find((row) => row.snapshot_storage_path);
  const details = await fetchPactOnChain(pact.creator_wallet, pact.pact_code, pact.tx_signature, {
    status: pact.status,
    evidenceHash: latestWithSnapshot?.evidence_hash ?? null,
    criteriaHash: pact.criteria_hash,
    amount: String(Math.round(Number(pact.amount_usdc) * 1_000_000)),
  });
  let hashValid = false;
  if (latestWithSnapshot?.snapshot_storage_path) {
    try {
      const bytes = await downloadSnapshot(latestWithSnapshot.snapshot_storage_path);
      hashValid = snapshotEvidenceHash(bytes) === details.evidenceHash;
    } catch (error) {
      log("warn", "No se pudo validar el snapshot contra la cadena", { message: redact(String(error)) });
    }
  }
  res.json({ ...details, hashValid });
}));

/** Verificación completa de servicio físico móvil (Foto en vivo + GPS Haversine + Gemini Vision + Solana). */
async function handleFieldEvidence(req: Request, res: Response, pactLookup: string, settleOnChain: boolean) {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const pact = await getPact(pactLookup);
  const photoBase64 = String(req.body?.photoBase64 ?? "");
  const latitude = Number(req.body?.latitude ?? req.body?.telemetry?.latitude);
  const longitude = Number(req.body?.longitude ?? req.body?.telemetry?.longitude);
  const isMockedLocation = Boolean(req.body?.isMockedLocation ?? req.body?.telemetry?.is_mocked_location);
  if (!photoBase64 || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new HttpError(400, "Faltan photoBase64, latitude o longitude");
  }

  const photoBytes = Buffer.from(photoBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
  const photoPath = await uploadPhoto(pact.pact_code, photoBytes);
  const capturedAt = new Date().toISOString();

  if (!settleOnChain) {
    const payload = { path: photoPath, latitude, longitude, capturedAt };
    await insertAuditLog({
      pact_id: pact.id,
      evidence_hash: sha256Hex(canonicalJson(payload)),
      snapshot_storage_path: photoPath,
      approved: false,
      reasoning: "Evidencia fotográfica y GPS registrada.",
      missing_items: [],
      prompt_injection_detected: false,
      solana_tx_signature: null,
      audio_url: null,
    }).catch((error) => log("warn", "No se pudo registrar evidencia de campo", { message: redact(String(error)) }));
    const url = await signedSnapshotUrl(photoPath).catch(() => null);
    res.json({ url, ...payload });
    return;
  }

  const criteria = criteriaObject(pact.criteria_json);
  const rawGeo = criteria.targetGeo as { latitude?: number; longitude?: number; maxRadiusMeters?: number } | undefined;
  const targetGeo =
    rawGeo && Number.isFinite(Number(rawGeo.latitude)) && Number.isFinite(Number(rawGeo.longitude))
      ? {
          latitude: Number(rawGeo.latitude),
          longitude: Number(rawGeo.longitude),
          maxRadiusMeters: Number(rawGeo.maxRadiusMeters ?? 250),
        }
      : undefined;

  const evalResult = await evaluateFieldEvidence({
    checklist: checklistFrom(criteria),
    photoBase64,
    latitude,
    longitude,
    isMockedLocation,
    targetGeo,
  });

  const verdict: PactVerdict = {
    approved: evalResult.approved,
    reasoning: evalResult.reasoning,
    missing_items: evalResult.missing_items,
    prompt_injection_detected: false,
  };
  const telemetrySummary = `photo_sha256=${sha256Hex(photoBytes)};lat=${latitude};lng=${longitude};dist_m=${evalResult.distanceMeters ?? "na"}`;
  const evidenceHash = evidenceDigest(telemetrySummary, verdict);
  const snapshotBytes = Buffer.from(canonicalJson({ markdown: telemetrySummary, verdict }), "utf8");
  const snapshotPath = await uploadSnapshot(pact.pact_code, snapshotBytes);

  const auditRow = await insertAuditLog({
    pact_id: pact.id,
    evidence_hash: evidenceHash,
    snapshot_storage_path: snapshotPath,
    approved: verdict.approved,
    reasoning: verdict.reasoning,
    missing_items: verdict.missing_items,
    prompt_injection_detected: false,
    solana_tx_signature: null,
    audio_url: null,
  });

  const solanaTx = await recordAudit(pact.pda_address, evidenceHash, verdict.approved);
  await patchAuditLog(auditRow.id, { solana_tx_signature: solanaTx }).catch(() => undefined);
  await patchPactByCode(pact.pact_code, {
    tx_signature: solanaTx,
    status: verdict.approved ? "released" : "rejected",
  }).catch(() => undefined);

  let audioBase64: string | undefined;
  if (config.elevenLabsApiKey) {
    audioBase64 = await synthesizeSpanish(verdictSpeech(verdict, pact.pact_code))
      .then((buf) => buf.toString("base64"))
      .catch(() => undefined);
  }

  const url = await signedSnapshotUrl(photoPath).catch(() => null);
  res.json({
    ...buildVerifyResponse({
      approved: verdict.approved,
      reasoning: verdict.reasoning,
      missing_items: verdict.missing_items,
      evidenceHash,
      solanaTx,
      audioBase64,
    }),
    photoPath,
    photoUrl: url,
    distanceMeters: evalResult.distanceMeters,
  });
}

app.post("/api/pacts/verify-field-evidence", asyncRoute(async (req, res) => {
  const pactId = validLookupId(String(req.body?.pactId ?? req.body?.pact_id ?? ""));
  await handleFieldEvidence(req, res, pactId, true);
}));

app.post("/pacts/:id/evidence", asyncRoute(async (req, res) => {
  const pactId = validLookupId(req.params.id);
  const settle = req.body?.verify === true;
  await handleFieldEvidence(req, res, pactId, settle);
}));

app.post("/pacts/:id/refund/prepare", asyncRoute(async (req, res) => {
  const pact = await getPact(validLookupId(req.params.id));
  if (!["funded", "pending", "rejected", "rejectedaudit", "changes_requested"].includes(pact.status.toLowerCase())) {
    throw new HttpError(409, "El estado actual del pacto no permite reembolso por expiración");
  }
  res.json(await prepareRefund(pact.pda_address));
}));

app.post("/pacts/:id/dispute/prepare", asyncRoute(async (req, res) => {
  const pact = await getPact(validLookupId(req.params.id));
  const caller = String(req.body?.caller ?? pact.creator_wallet);
  if (!["funded", "pending", "rejected", "rejectedaudit"].includes(pact.status.toLowerCase())) {
    throw new HttpError(409, "Solo se pueden disputar pactos activos antes de su liquidación");
  }
  res.json(await prepareMarkDisputed(pact.pda_address, caller));
}));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof Error ? redact(error.message) : "Error interno";
  if (status >= 500) log("error", message);
  res.status(status).json({ error: message.slice(0, 500) });
});

let activeServer: ReturnType<typeof app.listen> | null = null;

/** Arranca la API; los tests pueden pedir el puerto 0 y cerrarla después. */
export function listenApi(port = config.port): ReturnType<typeof app.listen> {
  if (activeServer) return activeServer;
  activeServer = app.listen(port, () => {
    log(
      "info",
      `API lista en :${port} (modo: ${isLocalDemoMode() ? "local-demo" : "devnet-live"}, verifier: ${
        process.env.VERIFIER_KEYPAIR_PATH ? "configurado" : isLocalDemoMode() ? "efímero-demo" : "sin configurar"
      })`,
    );
  });
  return activeServer;
}

export function closeApi(): Promise<void> {
  if (!activeServer) return Promise.resolve();
  const server = activeServer;
  activeServer = null;
  return new Promise((resolve) => server.close(() => resolve()));
}

// `npm start` levanta el puerto; los tests importan la app con autolisten=0.
if (process.env.CHASKI_API_AUTOLISTEN !== "0") listenApi();

export { app, detectPromptInjection };
