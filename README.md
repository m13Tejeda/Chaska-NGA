# Chaski-NGA / PactoVoice

Plataforma móvil de **acuerdos financieros y custodia programable** ("Escrow Agéntico") sobre **Solana Devnet**. Un pacto se crea por voz o QR, se financia con SPL Tokens en una vault PDA, y solo se libera cuando un agente verificador publica evidencia auditada (Firecrawl + Gemini), con voz en español (ElevenLabs) y sincronización en Supabase.

> **Estado:** Fase 1 (contrato Anchor + tests) en verificación final en Windows; Fase 2 (API + Supabase) implementada y con tests locales en verde. Las fases 3-4 se agregan con compuerta de verificación entre cada una.

## Versiones alineadas (compatibilidad verificada)

| Capa | Versión | Por qué |
|---|---|---|
| Anchor CLI / `anchor-lang` / `anchor-spl` | **0.32.1** | Línea oficial Coral; genera IDL que consume `@coral-xyz/anchor@0.32.1`. `anchor-cli 1.2.2` de crates.io pertenece al fork `otter-sec` (features `solana-v3/v4`) y no es compatible con el cliente TS 0.32.x, así que se descartó para "todo compatible". |
| Cliente TS | `@coral-xyz/anchor@0.32.1` + `@solana/web3.js@1.99.0` | MWA 3.0.2 exige web3.js 1.x. |
| Solana CLI (Agave) | **v2.2.14** | Última release con binario Windows; usa crates `solana-*` v2, igual que Anchor 0.32.1. |
| Rust | **1.86.0** | Toolchain host estable para Solana 2.2.x. |
| SPL Token TS | `@solana/spl-token@0.4.13` | Peer `@solana/web3.js ^1.95.5`. |
| `Cargo.lock` | fijado | `anchor-lang/anchor-spl = 0.32.1` exactos y `blake3 = 1.5.5` para evitar `ctutils 0.4.8` (exige Rust 1.87). No actualizar el lock sin revisar. |

Instalación local (Windows, sin WSL):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-toolchain.ps1
npm install
```

## Program ID

```text
Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a
```

> Lo generó `anchor build` a partir de `target/deploy/chaski_escrow-keypair.json`. Si regeneras las claves con `npm run keys:new`, ejecuta `npm run keys:sync` y actualiza `PROGRAM_ID` / `EXPO_PUBLIC_PROGRAM_ID` en `.env`.

Antes del primer deploy:

```powershell
npm run keys:new     # crea target/deploy/chaski_escrow-keypair.json
npm run keys:sync    # reescribe declare_id! y Anchor.toml con el ID real
```

El ID resultante se documenta aquí de forma definitiva y se usa en `apps/mobile`, `apps/api` y `apps/web`.

## Arquitectura del programa

- `PactAccount` PDA: `["pact", creator, pact_id]` (`pact_id` ≤ 32 bytes).
- `vault`: ATA del PDA para el mint acordado; el creador fondea con CPI.
- `create_pact(pact_id, amount, deadline, criteria_hash)`: valida monto, fecha y hash; fija `worker` y `verifier_agent`.
- `record_audit_and_release(evidence_hash, approved)`: firma el agente verificador **o** el creador (modo manual). Con `approved=true` transfiere el 100% al worker y emite `PactReleased`; con `false` conserva fondos y emite `AuditRejected`.
- `refund_expired()`: el creador recupera fondos después del deadline; emite `PactRefunded`.
- Errores tipados y eventos en `programs/chaski_escrow/src/lib.rs`.

Tests: `tests/chaski_escrow.ts` cubren creación, liberación, rechazo sin movimiento de fondos, reembolso, doble reembolso, firma no autorizada y validaciones.

```powershell
npm run build
npm test
```

En Windows, `npm test` usa `scripts/test-localnet.ps1`: arranca `solana-test-validator` con `--log` (evita el symlink que exige privilegios), precarga el `.so` con `--bpf-program` y ejecuta la suite con `anchor test --skip-local-validator --skip-deploy`. No depende del faucet: el wallet del provider ya nace fondeado y los firmantes secundarios se fondean por transferencia.

## Configuración

Copiar `.env.example` a `.env` y completar. Las keys se guardan **solo** en `.env` local (ignorado por git): Firecrawl, ElevenLabs, Gemini, Supabase y Pollar testnet. **Rotarlas al terminar el evento.**

La llave del agente verificador se genera y fondea aparte (nunca va al repo):

```powershell
$env:PATH = "$env:LOCALAPPDATA\chaski-tools\bin;$env:PATH"
New-Item -ItemType Directory -Force -Path keypairs | Out-Null
solana-keygen new --no-bip39-passphrase --force -o keypairs/verifier.json
solana airdrop 2 (solana-keygen pubkey keypairs/verifier.json) --url https://api.devnet.solana.com
```

### Deploy en Devnet

El RPC público ya no sirve `requestAirdrop` (HTTP 410): usa el faucet web o el script, que calcula el saldo necesario a partir del tamaño del `.so`, intenta los faucets PoW y valida antes de desplegar.

```powershell
# Si la authority no tiene ~1.5 SOL, solicítalos en:
# https://faucet.solana.com/?walletAddress=<AUTHORITY>&amount=1&cluster=devnet
powershell -ExecutionPolicy Bypass -File scripts\deploy-devnet.ps1
```

El deploy queda registrado en `https://explorer.solana.com/address/Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a?cluster=devnet` (firma `4PML7sxynULyoU5z9bqzV28h4pihjB5uks15pvD1yrn6c2TYu82T1uJK8qAiro36QvvgzZbpYMwGc5Sc8KxPiVc6`). Usa el mint real de USDC Devnet en `USDC_DEVNET_MINT` / `EXPO_PUBLIC_USDC_DEVNET_MINT`.

### API y Supabase

```powershell
supabase db push                 # aplica supabase/migrations/001_initial_schema.sql
npm run build --prefix apps/api  # tsc, sin salida
npm test --prefix apps/api       # tests locales, sin keys ni red
npm run dev --prefix apps/api    # http://localhost:3001
```

Endpoints principales (spec):

| Método | Ruta | Función |
|---|---|---|
| `GET` | `/health` | Estado del servicio; nunca devuelve secretos. |
| `POST` | `/api/voice/parse-pact` | ElevenLabs STT + Gemini → `{title, amount_usdc, target_url, deadline_hours, checklist}`. |
| `POST` | `/api/pacts/verify` | Firecrawl → Gemini → SHA-256(markdown+veredicto) → Storage → `audit_logs` → firma Anchor → TTS. Devuelve `{approved, reasoning, missing_items, evidenceHash, solanaTx, audioBase64}`. |
| `GET` | `/api/pacts/:id/onchain` | Estado real de la PDA, hashes y validación del SHA-256 del snapshot. |

Alias retrocompatibles: `/voice/transcribe`, `/voice/speak`, `/voice/agent-url`, `/pacts/prepare`, `/pacts/submit`, `/pacts/:id`, `/pacts/:id/audit` y `/pacts/:id/refund/prepare`.

El contenido scrapeado se trata como **datos hostiles** dentro de `<untrusted_web_content>`; nunca se concatena al system prompt. Firecrawl usa `checkPromptInjection`, `storeInCache:false` y `zeroDataRetention` configurable; la heurística local y el esquema estricto de Gemini son defensas adicionales.

### Sponsors y tracks

| Sponsor / track | Integración |
|---|---|
| **Solana / DeFi / Agentic** | Programa Anchor en Rust con PDA `["pact", creator, pact_id]`, vault ATA SPL Token y firma `verifier_agent`. Devnet. |
| **Solana Mobile / Seeker** | App Expo nativa de la plantilla `solana-mobile`, MWA real, insignia *Seeker Verified — 0% Fee*, Solana Pay y APK EAS. |
| **Pollar** | Login con Google, wallet embebida con fees patrocinados y rampa local, junto al flujo MWA. |
| **Firecrawl** | `/v1/scrape` en Markdown con extracción JSON y aislamiento anti-prompt-injection. |
| **ElevenLabs** | STT `scribe_v2`, TTS en español y Signed URL de ElevenAgents; sin `speechSynthesis`. |
| **Supabase** | Postgres + Storage `pact-evidences` + Realtime para pactos y auditorías. |

### Móvil y entrega final

```powershell
npm run doctor --prefix apps/mobile
npm run android --prefix apps/mobile      # con emulador/SDK Android
npm run apk --prefix apps/mobile          # EAS build --platform android --profile apk
```

La web pública sirve `/pact/[id]` (recibo auditable) y `/demo-target` (panel editable en vivo para demostrar rechazo hablado y liberación). El video final dura **1:50** (cumple ≤ 2 min de Pollar y < 3 min de Solana).
