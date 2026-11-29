import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// La raíz del monorepo es la única fuente de secretos. Nunca se imprimen.
const candidates = [
  path.resolve(__dirname, "../../../.env"),
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
];
for (const candidate of candidates) {
  if (fs.existsSync(candidate)) dotenv.config({ path: candidate, override: false });
}

const env = (key: string, fallback = ""): string => process.env[key] ?? fallback;

export const config = {
  port: Number(env("PORT", "3001")),
  apiPublicUrl: env("API_PUBLIC_URL", "http://localhost:3001"),
  webPublicUrl: env("WEB_PUBLIC_URL", "http://localhost:3000"),

  solanaRpcUrl: env("SOLANA_RPC_URL", "https://api.devnet.solana.com"),
  commitment: "confirmed" as const,
  programId: env("PROGRAM_ID"),
  verifierKeypairPath: path.resolve(
    __dirname,
    "../../..",
    env("VERIFIER_KEYPAIR_PATH", "./keypairs/verifier.json"),
  ),

  firecrawlApiKey: env("FIRECRAWL_API_KEY"),
  firecrawlApiVersion: env("FIRECRAWL_API_VERSION", "v2"),
  firecrawlCheckPromptInjection: env("FIRECRAWL_CHECK_PROMPT_INJECTION", "true") === "true",
  firecrawlZeroDataRetention: env("FIRECRAWL_ZERO_DATA_RETENTION", "false") === "true",
  firecrawlAllowedDomains: env("FIRECRAWL_ALLOWED_DOMAINS", "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean),
  firecrawlTimeoutMs: Number(env("FIRECRAWL_TIMEOUT_MS", "30000")),

  elevenLabsApiKey: env("ELEVENLABS_API_KEY"),
  elevenLabsSttModel: env("ELEVENLABS_STT_MODEL", "scribe_v2"),
  elevenLabsSttLanguage: env("ELEVENLABS_STT_LANGUAGE", "es"),
  elevenLabsTtsVoiceId: env("ELEVENLABS_TTS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb"),
  elevenLabsTtsModel: env("ELEVENLABS_TTS_MODEL", "eleven_multilingual_v2"),
  elevenLabsAgentId: env("ELEVENLABS_AGENT_ID"),

  geminiApiKey: env("GEMINI_API_KEY"),
  geminiModel: env("GEMINI_MODEL", "gemini-2.5-flash"),

  supabaseUrl: env("SUPABASE_URL"),
  supabaseServiceRoleKey: env("SUPABASE_SERVICE_ROLE_KEY"),
  supabaseAnonKey: env("SUPABASE_ANON_KEY"),
  supabaseBucket: env("SUPABASE_BUCKET", "pact-evidences"),
};

/** Nombres de configuración ausentes (nunca valores). */
export function missingConfig(keys: Array<keyof typeof config>): string[] {
  return keys.filter((key) => !String(config[key] ?? "").trim());
}

/** Sustituye cualquier secreto presente en un texto antes de loguearlo. */
export function redact(text: string): string {
  let output = String(text);
  const secretKeys = Object.keys(process.env).filter((key) =>
    /(KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)/i.test(key),
  );
  for (const key of secretKeys) {
    const value = process.env[key];
    if (value && value.length >= 6) output = output.split(value).join("***");
  }
  return output;
}

export function log(level: "info" | "warn" | "error", message: string, meta?: unknown): void {
  const line = `[chaski-api] ${level.toUpperCase()} ${message}`;
  const safe = redact(meta === undefined ? line : `${line} ${JSON.stringify(meta)}`);
  if (level === "error") console.error(safe);
  else if (level === "warn") console.warn(safe);
  else console.log(safe);
}
