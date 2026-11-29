# Chaski (PactoVoice) — Escrow Agéntico Voice-First con Verifiable AI en Solana

Plataforma móvil nativa de **acuerdos financieros protegidos y custodia programable** en dólares digitales (**SPL USDC** sobre **Solana Devnet**). Un acuerdo comercial se dicta por voz en español (**ElevenLabs STT + Gemini Structured Outputs**), bloquea los fondos en una bóveda PDA no custodial (**MWA / Solana Seeker SGT / Pollar Gasless**), audita evidencia real en vivo (**Firecrawl** en web/PDF o **Foto + GPS** en campo) con **escudo Anti-Prompt-Injection**, ancla la huella criptográfica `SHA-256` en cadena (**Verifiable AI**) y liquida el pago en **menos de 1 segundo** narrando el veredicto en español (**ElevenLabs TTS**).

---

## ⚡ Evaluación Rápida para Jurado y Pruebas Locales (Sin API Keys — 60 segundos)

Para facilitar la auditoría técnica inmediata sin exigir llaves de pago ni saldo en Devnet, incluimos una suite automatizada E2E y un entorno interactivo local:

### 1. Instalar dependencias y correr verificación integral (13 tests + builds)
```powershell
npm ci --prefix apps/api
npm ci --prefix apps/web
npm ci
npm run verify
```
`npm run verify` valida automáticamente:
- Compilación estricta TypeScript de `apps/api` y carga real del IDL Anchor `0.32.1` (`createPact`, `recordAuditAndRelease`, `refundExpired`, `markDisputed`).
- **13 tests automatizados** (`core.test.ts` + `e2e-demo.test.ts`): canonicalización `SHA-256`, bloqueo SSRF, aislamiento `<untrusted_web_content>`, **rechazo sin mover fondos → bloqueo de ataque Prompt Injection → re-auditoría exitosa tras corrección → verificación `SHA-256` on-chain**, geocerca GPS Haversine + detección anti-spoofing y congelamiento por disputa.
- Build de producción de `apps/web` (Next.js 15 SSR).

### 2. Levantar Demo Interactiva en Vivo en 1 comando (`npm run demo:local`)
```powershell
npm run demo:local
```
Si aún no has configurado `.env`, levanta automáticamente el sandbox local con un pacto semilla listo para probar:
1. Abre **`http://localhost:3000/demo-target`** y desactiva el botón de WhatsApp o activa el payload de **Prompt Injection** (se guarda en el servidor con SSR real).
2. Ejecuta una auditoría contra el pacto semilla:
   ```powershell
   Invoke-RestMethod -Uri "http://localhost:3001/api/pacts/verify" -Method Post -ContentType "application/json" -Body '{"pactId":"demo-pacto"}'
   ```
3. Abre el recibo público auditable en **`http://localhost:3000/pact/demo-pacto`** para ver el historial de corridas, los ítems faltantes, la alerta de inyección bloqueada, el `SHA-256` verificado y el estado liberado al reactivar los requisitos.

---

## 🔗 Despliegue Real en Solana Devnet

- **Program ID (`chaski_escrow`):** `Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a`
- **Solana Explorer (Devnet):** `https://explorer.solana.com/address/Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a?cluster=devnet`
- **USDC Devnet Mint:** `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`

### Arquitectura On-Chain (`programs/chaski_escrow/src/lib.rs`)
- **Cuenta `PactAccount` (PDA `["pact", creator, pact_id]`):** Almacena `creator`, `worker` (inmutable), `verifier_agent`, `mint`, `amount`, `deadline`, `criteria_hash` (`[u8; 32]`), `evidence_hash` (`[u8; 32]`) y `status` (`Funded`, `RejectedAudit`, `Released`, `Refunded`, `Disputed`).
- **Instrucciones:**
  1. `create_pact(pact_id, amount, deadline, criteria_hash)`: Inicializa la PDA y transfiere SPL USDC del `creator` al `vault` ATA controlado por la PDA.
  2. `record_audit_and_release(evidence_hash, approved)`: Firmable por `verifier_agent` o `creator` (nunca puede desviar fondos a otra wallet: `constraint = worker_ata.owner == worker.key()`). Soporta **re-auditorías** tras `RejectedAudit` y resolución de `Disputed`.
  3. `refund_expired()`: Permite al `creator` recuperar el 100% de sus USDC tras `deadline` si el pacto sigue en `Funded` o `RejectedAudit`.
  4. `mark_disputed()`: Firmable por `creator` o `worker` antes del `deadline` para congelar reembolsos unilaterales ante controversias.

### Ejecutar Tests del Contrato Anchor en Localnet (Windows sin WSL)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-toolchain.ps1
npm run build
npm test
```
*(Usa `scripts/test-localnet.ps1` para arrancar `solana-test-validator` sin requerir permisos de administrador por symlinks en Windows).*

---

## 🏆 Matriz de Cumplimiento por Track / Sponsor

| Track / Sponsor | Archivos Clave de Implementación | Integración Técnica Verificable |
| :--- | :--- | :--- |
| **Solana Overall / DeFi** | `programs/chaski_escrow/src/lib.rs`, `apps/api/src/lib/solana.ts` | Programa propio en Rust/Anchor `0.32.1` en Devnet, custodia no custodial SPL USDC en Vault ATA, creación idempotente de `worker_ata` y QR **Solana Pay**. |
| **Agentic App (Verifiable AI)** | `apps/api/src/lib/ai.ts`, `apps/api/src/lib/hash.ts` | Gemini Structured Outputs (`temperature: 0.1`), huella canónica `SHA-256(markdown + verdict)` verificada bit a bit en `GET /api/pacts/:id/onchain`. |
| **Firecrawl** | `apps/api/src/lib/firecrawl.ts`, `apps/web/app/demo-target/page.tsx` | `/v2/scrape` (con fallback a `/v1/scrape`), `checkPromptInjection`, bloqueo anti-SSRF y aislamiento `<untrusted_web_content>`. |
| **ElevenLabs** | `apps/api/src/lib/elevenlabs.ts`, `apps/mobile/src/features/chaski/services/elevenlabs.ts` | STT real (`scribe_v2`), síntesis hablada de veredictos en español (`eleven_multilingual_v2`) y Signed URL de **ElevenAgents** (cero `speechSynthesis`). |
| **Pollar** | `apps/mobile/src/features/chaski/services/pollar.tsx` | `@pollar/react-native` con login social Google, wallet Solana embebida, fees patrocinados hacia la Vault ATA y rampa local QR/PIX/SPEI. |
| **Solana Mobile / Seeker** | `apps/mobile/src/features/chaski/chaski-feature.tsx`, `services/solana.ts`, `services/seeker.tsx` | APK nativo Expo / React Native (`solana-mobile`), firma real **MWA 3.0.2**, detección on-chain del **Seeker Genesis Token (SGT — 0% Fee)** y cámara + GPS nativos. |
| **Supabase** | `supabase/migrations/001_initial_schema.sql`, `apps/api/src/lib/supabase.ts`, `apps/mobile/src/features/chaski/services/supabase.ts` | PostgreSQL con RLS, Storage privado `pact-evidences` con URLs firmadas y canales `supabase_realtime` en móvil y web. |

---

## 🧩 Mapa de Servicios (Un proveedor = un módulo)

Todas las integraciones de terceros están detrás de una única fachada pública por proveedor. Ninguna pantalla importa el SDK del sponsor directamente; los archivos antiguos quedan como re-exports para no romper imports ni enlaces.

| Proveedor | Backend (canónico) | Móvil (canónico) | Re-exports de compatibilidad |
| :--- | :--- | :--- | :--- |
| **Solana / Anchor / MWA / Solana Pay** | `apps/api/src/lib/solana.ts` | `apps/mobile/src/features/chaski/services/solana.ts` | `mwa.ts`, `solana-pay.ts` |
| **Supabase (DB + Storage + Realtime)** | `apps/api/src/lib/supabase.ts` | `apps/mobile/src/features/chaski/services/supabase.ts` | `realtime.ts` |
| **Firecrawl (anti prompt injection)** | `apps/api/src/lib/firecrawl.ts` | — (se consume vía `apps/api`) | — |
| **ElevenLabs (STT/TTS/Agents)** | `apps/api/src/lib/elevenlabs.ts` | `apps/mobile/src/features/chaski/services/elevenlabs.ts` | `voice.ts` |
| **Gemini (Structured Outputs)** | `apps/api/src/lib/ai.ts` | — (se consume vía `apps/api`) | — |
| **Pollar (Google + wallet + rampa)** | — (config vía `.env`) | `apps/mobile/src/features/chaski/services/pollar.tsx` | `chaski-provider.tsx`, `pollar-panel.tsx` |
| **Solana Mobile / Seeker (SGT + .skr)** | — | `apps/mobile/src/features/chaski/services/seeker.tsx` | `use-has-seeker-genesis-token.ts`, `use-get-primary-skr-domain.ts`, `seeker-badge.ts`, `mainnet-rpc.ts` |

La fachada agregada del backend está en `apps/api/src/lib/index.ts` (`solana`, `supabase`, `firecrawl`, `elevenlabs`, `ai`).

---

## 🚀 Modo Completo con Credenciales Reales y App Móvil Nativa

1. Copia `.env.example` a `.env` y rellena tus credenciales de **Firecrawl**, **ElevenLabs**, **Gemini**, **Supabase** y **Pollar** (deja `CHASKI_DEMO_MODE=` vacío).
2. Aplica el esquema SQL en Supabase (`supabase/migrations/001_initial_schema.sql`) y genera el keypair del agente verificador:
   ```powershell
   New-Item -ItemType Directory -Force -Path keypairs | Out-Null
   solana-keygen new --no-bip39-passphrase --force -o keypairs/verifier.json
   ```
3. Levanta backend y web pública (usa un túnel HTTPS como Cloudflare Tunnel / ngrok o despliega `apps/web` en Vercel para que Firecrawl Cloud acceda a `/demo-target`):
   ```powershell
   npm run dev --prefix apps/api
   npm run dev --prefix apps/web
   ```
4. Compila o ejecuta la aplicación móvil nativa (`apps/mobile`):
   ```powershell
   npm ci --prefix apps/mobile
   npm run android --prefix apps/mobile   # Desarrollo en dispositivo/emulador Android o Seeker
   npm run apk --prefix apps/mobile       # Build de APK instalable con EAS
   ```

---

## 🎬 Guion Recomendado para Video Demo Ganador (1 min 50 s — Cumple ≤2 min Pollar y <3 min Solana)

1. **0:00 – 0:20 (Problema y Acceso Dual):** Muestra la pantalla móvil con conexión **MWA / Seeker Verified (0% Fee)** junto al login con Google y rampa QR de **Pollar**.
2. **0:20 – 0:45 (Pacto por Voz y Custodia USDC):** Dicta en español el acuerdo para la web de Estudio Norte → Gemini genera el checklist → firma y bloquea USDC en la bóveda PDA en Solana Devnet.
3. **0:45 – 1:15 (Rechazo Auditable + Escudo Anti-Injection):** En `/demo-target` desactiva el botón de WhatsApp y activa el texto de *Prompt Injection* → pulsa **Auditar entrega web** → **ElevenLabs** explica en español que bloqueó la manipulación y que falta el botón de WhatsApp mientras los USDC siguen protegidos.
4. **1:15 – 1:50 (Corrección, Liquidación <1s y Recibo `/pact/[id]`):** Reactiva WhatsApp y quita la inyección en `/demo-target` → vuelve a pulsar **Auditar entrega web** → liberación atómica de USDC al proveedor en Solana + confirmación hablada + apertura del certificado `/pact/[id]` mostrando `SHA-256 VERIFICADO EN CADENA`.
