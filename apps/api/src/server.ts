import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { config, log, redact } from "./config";
import { hashCriteria } from "./lib/hash";
import { PromptInjectionError, buildEvidenceEnvelope, detectPromptInjection, scrapeSnapshot } from "./lib/firecrawl";
import { evaluateEvidence, verdictSpeech } from "./lib/ai";
import { getAgentSignedUrl, synthesizeSpanish, transcribeAudio } from "./lib/elevenlabs";
import {
  getPact,
  insertAuditEvent,
  insertEvidence,
  insertPact,
  listEvidence,
  patchPact,
  signedSnapshotUrl,
  uploadPhoto,
  uploadSnapshot,
} from "./lib/supabase";
import { prepareCreatePact, prepareRefund, recordAudit, submitSignedTransaction, verifierPublicKey } from "./lib/solana";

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

function validPactId(id: string): string {
  if (!id || Buffer.byteLength(id, "utf8") > 32) throw new HttpError(400, "pactId debe tener 1..32 bytes");
  return id;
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

// --- Voz (ElevenLabs) -------------------------------------------------------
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
  requireEnv(["PROGRAM_ID", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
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

  const criteriaHash = hashCriteria(body.criteria);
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
    id: pactId,
    pda: prepared.pda,
    creator: body.creator,
    worker: body.worker,
    verifier_agent: prepared.verifierAgent,
    mint: body.mint,
    amount: String(amount),
    deadline: String(deadline),
    criteria: JSON.stringify(body.criteria),
    criteria_hash: criteriaHash,
    transcript: body.transcript ? String(body.transcript).slice(0, 8000) : null,
    source_url: body.sourceUrl ? String(body.sourceUrl) : null,
  });
  res.json({ ...prepared, pactId, criteriaHash });
}));

app.post("/pacts/submit", asyncRoute(async (req, res) => {
  requireEnv(["PROGRAM_ID"]);
  const signed = String(req.body?.signedTransaction ?? "");
  if (!signed) throw new HttpError(400, "Falta 'signedTransaction'");
  const signature = await submitSignedTransaction(signed);
  const pactId = validPactId(String(req.body?.pactId ?? ""));
  await patchPact(pactId, { signature }).catch(() => undefined);
  await insertAuditEvent(pactId, "PactCreated", { signature }).catch(() => undefined);
  res.json({ signature });
}));

app.get("/pacts/:id", asyncRoute(async (req, res) => {
  const pact = await getPact(validPactId(req.params.id));
  const evidence = await listEvidence(pact.id);
  let snapshotUrl: string | null = null;
  if (evidence.length > 0 && typeof evidence[0].snapshot_path === "string") {
    snapshotUrl = await signedSnapshotUrl(evidence[0].snapshot_path).catch(() => null);
  }
  res.json({ pact, evidence, snapshotUrl });
}));

/**
 * Pipeline completo: Firecrawl (snapshot + SHA-256) → Gemini Structured Outputs
 * → Storage/Supabase → firma del verifier en la PDA → TTS opcional.
 */
app.post("/pacts/:id/audit", asyncRoute(async (req, res) => {
  requireEnv(["FIRECRAWL_API_KEY", "GEMINI_API_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "PROGRAM_ID"]);
  const pact = await getPact(validPactId(req.params.id));
  if (pact.status !== "pending") throw new HttpError(409, "El pacto ya fue resuelto");
  const sourceUrl = String(req.body?.sourceUrl ?? pact.source_url ?? "");
  if (!sourceUrl) throw new HttpError(400, "Falta 'sourceUrl'");

  let markdown = "";
  let sha256: string;
  let snapshotPath = `bloqueado/${pact.id}/${Date.now()}`;
  let injected = false;
  let rationale = "";

  try {
    const snapshot = await scrapeSnapshot(sourceUrl);
    markdown = snapshot.markdown;
    sha256 = snapshot.sha256;
    snapshotPath = await uploadSnapshot(pact.id, snapshot.bytes);
  } catch (error) {
    if (!(error instanceof PromptInjectionError)) throw error;
    injected = true;
    sha256 = hashCriteria({ injection: sourceUrl });
    rationale = "Firecrawl detectó contenido hostil; la evidencia se descarta sin pasar al modelo.";
    log("warn", "Snapshot bloqueado por prompt injection");
  }

  const criteria = JSON.parse(pact.criteria) as unknown;
  const result = await evaluateEvidence(buildEvidenceEnvelope({
    criteria,
    snapshot: markdown,
    sourceUrl,
    sha256,
  }), injected);
  if (injected) result.rationale = rationale;

  await insertEvidence({
    pact_id: pact.id,
    source_url: sourceUrl,
    snapshot_path: snapshotPath,
    snapshot_sha256: sha256,
    verdict: result.verdict,
    confidence: result.confidence,
    rationale: result.rationale,
    injected,
  }).catch((error) => log("error", "No se pudo guardar evidence", { message: redact(String(error)) }));

  let signature: string;
  try {
    signature = await recordAudit(pact.pda, sha256, result.verdict === "approved");
  } catch (error) {
    await patchPact(pact.id, { audit_verdict: result.verdict }).catch(() => undefined);
    await insertAuditEvent(pact.id, "chain_failed", {
      verdict: result.verdict, sha256, error: redact(String(error)),
    }).catch(() => undefined);
    throw new HttpError(502, `La auditoría terminó pero la cadena falló: ${redact(String(error)).slice(0, 240)}`);
  }

  await patchPact(pact.id, {
    evidence_hash: sha256,
    status: result.verdict === "approved" ? "released" : "pending",
    audit_verdict: result.verdict,
    source_url: sourceUrl,
    signature,
  });
  await insertAuditEvent(pact.id, result.verdict === "approved" ? "PactReleased" : "AuditRejected", {
    verdict: result.verdict,
    confidence: result.confidence,
    rationale: result.rationale,
    evidenceHash: sha256,
    sourceUrl,
    injected,
  }, signature);

  const response: Record<string, unknown> = {
    pactId: pact.id,
    verdict: result.verdict,
    confidence: result.confidence,
    rationale: result.rationale,
    evidenceHash: sha256,
    snapshotPath,
    signature,
    injected,
    model: result.model,
  };
  if (req.body?.speak === true && config.elevenLabsApiKey) {
    response.audioBase64 = (await synthesizeSpanish(verdictSpeech(result, pact.id))).toString("base64");
  }
  res.json(response);
}));

/** Evidencia de campo: foto + geolocalización capturadas en la app nativa. */
app.post("/pacts/:id/evidence", asyncRoute(async (req, res) => {
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const pactId = validPactId(req.params.id);
  await getPact(pactId);
  const photoBase64 = String(req.body?.photoBase64 ?? "");
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  if (!photoBase64 || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new HttpError(400, "Faltan photoBase64, latitude o longitude");
  }
  const path = await uploadPhoto(pactId, Buffer.from(photoBase64, "base64"));
  const payload = { path, latitude, longitude, capturedAt: new Date().toISOString() };
  await insertAuditEvent(pactId, "field_evidence", payload);
  const url = await signedSnapshotUrl(path).catch(() => null);
  res.json({ path, url, ...payload });
}));

app.post("/pacts/:id/refund/prepare", asyncRoute(async (req, res) => {
  requireEnv(["PROGRAM_ID"]);
  const pact = await getPact(validPactId(req.params.id));
  if (pact.status !== "pending") throw new HttpError(409, "Solo se pueden reembolsar pactos pendientes");
  res.json(await prepareRefund(pact.pda));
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
