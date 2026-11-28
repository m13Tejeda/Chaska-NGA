import { config, log } from "../config";

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { "xi-api-key": config.elevenLabsApiKey, ...extra };
}

/** STT real con ElevenLabs scribe: nunca se usa window.speechSynthesis. */
export async function transcribeAudio(audio: Buffer, filename: string, mimetype: string): Promise<string> {
  if (!config.elevenLabsApiKey) throw new Error("Falta ELEVENLABS_API_KEY");
  const bytes = new Uint8Array(audio.byteLength);
  bytes.set(audio);
  const form = new FormData();
  form.append("model_id", config.elevenLabsSttModel);
  form.append("language_code", config.elevenLabsSttLanguage);
  form.append("file", new Blob([bytes], { type: mimetype || "audio/webm" }), filename || "voice.webm");

  const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: headers(),
    body: form,
  });
  const payload = (await response.json().catch(() => ({}))) as { text?: string; detail?: unknown };
  if (!response.ok) throw new Error(`ElevenLabs STT ${response.status}: ${JSON.stringify(payload.detail ?? payload).slice(0, 300)}`);
  if (typeof payload.text !== "string") throw new Error("ElevenLabs STT no devolvió texto");
  return payload.text;
}

/** TTS en español: devuelve MP3 listo para reproducir en la app nativa. */
export async function synthesizeSpanish(text: string): Promise<Buffer> {
  if (!config.elevenLabsApiKey) throw new Error("Falta ELEVENLABS_API_KEY");
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.elevenLabsTtsVoiceId)}`,
    {
      method: "POST",
      headers: headers({ "Content-Type": "application/json", Accept: "audio/mpeg" }),
      body: JSON.stringify({
        text: text.slice(0, 5000),
        model_id: config.elevenLabsTtsModel,
        voice_settings: { stability: 0.5, similarity_boost: 0.75, language: "es" },
      }),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`ElevenLabs TTS ${response.status}: ${detail.slice(0, 300)}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** ElevenAgents: URL firmada efímera para el widget/agente conversacional. */
export async function getAgentSignedUrl(): Promise<string> {
  if (!config.elevenLabsApiKey || !config.elevenLabsAgentId) {
    throw new Error("Faltan ELEVENLABS_API_KEY o ELEVENLABS_AGENT_ID");
  }
  const query = new URLSearchParams({ agent_id: config.elevenLabsAgentId });
  const response = await fetch(`https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?${query}`, {
    headers: headers(),
  });
  const payload = (await response.json().catch(() => ({}))) as { signed_url?: string };
  if (!response.ok || !payload.signed_url) throw new Error(`ElevenAgents ${response.status}`);
  log("info", "Signed URL de ElevenAgents generada");
  return payload.signed_url;
}
