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
import { evaluatePactEvidence, parsePactFromText, verdictSpeech, type PactVerdict } from "./lib/ai";
import { getAgentSignedUrl, synthesizeSpanish, transcribeAudio } from "./lib/elevenlabs";
import {
  downloadSnapshot,
  getPact,
  insertAuditLog,
  insertPact,
  listAuditLogs,
  patchAuditLog,
  patchPactByCode,
  signedSnapshotUrl,
  uploadPhoto,
  uploadSnapshot,
  type AuditLogRow,
  type PactRow,
} from "./lib/supabase";
import {
  assertChainReady,
  fetchPactOnChain,
  prepareCreatePact,
  prepareRefund,
  recordAudit,
  snapshotEvidenceHash,
  submitSignedTransaction,
} from "./lib/solana";

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const app = express();
app.use(express.json({ limit: "1mb" }));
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
  if (!Array.isArray(criteria.checklist)) return [];
  return criteria.checklist
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .slice(0, 20);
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
    source_url: pact.target_url,
    snapshot_sha256: logRow.evidence_hash,
    verdict: logRow.approved === true ? "approved" : "rejected",
    confidence: logRow.approved === true ? 1 : 0,
    rationale: logRow.reasoning,
    injected: logRow.prompt_injection_detected === true,
    created_at: logRow.created_at,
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
    solanaTx = await recordAudit(pact.pda_address, evidenceHash, verdict.approved);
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
    cluster: process.env.SOLANA_CLUSTER ?? "devnet",
    programId: config.programId ? "configurado" : "sin configurar",
    secrets: {
      firecrawl: Boolean(config.firecrawlApiKey),
      elevenlabs: Boolean(config.elevenLabsApiKey),
      gemini: Boolean(config.geminiApiKey),
      supabase: Boolean(config.supabaseUrl && config.supabaseServiceRoleKey),
    },
  });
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

// --- Pactos ----------------------------------------------------------------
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
  const signature = await submitSignedTransaction(signed);
  const pactId = validPactId(String(req.body?.pactId ?? ""));
  await patchPactByCode(pactId, { tx_signature: signature }).catch(() => undefined);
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
    pact,
    audit_logs: auditLogs,
    snapshotUrl,
    // Alias de compatibilidad para móvil/web: se deriva de audit_logs.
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
  const details = await fetchPactOnChain(pact.creator_wallet, pact.pact_code, pact.tx_signature);
  const auditLogs = await listAuditLogs(pact.id);
  const latestWithSnapshot = auditLogs.find((row) => row.snapshot_storage_path);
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

/** Evidencia de campo: foto + geolocalización capturadas en la app nativa. */
app.post("/pacts/:id/evidence", asyncRoute(async (req, res) => {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const pact = await getPact(validLookupId(req.params.id));
  const photoBase64 = String(req.body?.photoBase64 ?? "");
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  if (!photoBase64 || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new HttpError(400, "Faltan photoBase64, latitude o longitude");
  }
  const path = await uploadPhoto(pact.pact_code, Buffer.from(photoBase64, "base64"));
  const payload = { path, latitude, longitude, capturedAt: new Date().toISOString() };
  await insertAuditLog({
    pact_id: pact.id,
    evidence_hash: sha256Hex(canonicalJson(payload)),
    snapshot_storage_path: path,
    approved: false,
    reasoning: "Evidencia de campo registrada; pendiente de verificación.",
    missing_items: [],
    prompt_injection_detected: false,
    solana_tx_signature: null,
    audio_url: null,
  }).catch((error) => log("warn", "No se pudo registrar la evidencia de campo", { message: redact(String(error)) }));
  const url = await signedSnapshotUrl(path).catch(() => null);
  res.json({ url, ...payload });
}));

app.post("/pacts/:id/refund/prepare", asyncRoute(async (req, res) => {
  const pact = await getPact(validLookupId(req.params.id));
  if (!["funded", "pending"].includes(pact.status)) {
    throw new HttpError(409, "Solo se pueden reembolsar pactos fondeados o pendientes");
  }
  res.json(await prepareRefund(pact.pda_address));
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
    log("info", `API lista en :${port} (verifier: ${process.env.VERIFIER_KEYPAIR_PATH ? "configurado" : "sin configurar"})`);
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
