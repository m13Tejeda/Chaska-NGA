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

## Program ID (Devnet)

```text
6HpwuKiNVbDhnJEZt1qmrF2ZUw7qjP1FqyiAwhrKmLuE
```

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

Copiar `.env.example` a `.env` y completar. Las claves ya entregadas para el hackathon se guardan **solo** en `.env` local (ignorado por git): Firecrawl (v2 con fallback v1), ElevenLabs (STT/TTS) y Pollar testnet. **Rotarlas al terminar el evento.**

### Fase 2: API y Supabase

```powershell
supabase db push                 # aplica supabase/migrations/001_initial_schema.sql
npm run build --prefix apps/api  # tsc, sin salida
npm test --prefix apps/api       # 6 tests locales, sin keys ni red
npm run dev --prefix apps/api    # http://localhost:3001
```

Endpoints principales:

| Método | Ruta | Función |
|---|---|---|
| `GET` | `/health` | Estado del servicio; nunca devuelve secretos. |
| `POST` | `/voice/transcribe` | STT real con ElevenLabs `scribe_v2`. |
| `POST` | `/voice/speak` | TTS en español; devuelve MP3. |
| `GET` | `/voice/agent-url` | Signed URL efímera de ElevenAgents. |
| `POST` | `/pacts/prepare` | Calcula `criteria_hash`, deriva PDA/vault y guarda el pacto. |
| `POST` | `/pacts/submit` | Envía la tx ya firmada por MWA. |
| `GET` | `/pacts/:id` | Pacto, evidencia y URL firmada del snapshot. |
| `POST` | `/pacts/:id/audit` | Firecrawl → Gemini → Storage → firma Anchor → TTS opcional. |
| `POST` | `/pacts/:id/refund/prepare` | Prepara el refund para que lo firme el creador. |

El contenido scrapeado se trata como **datos hostiles** dentro de `<untrusted_evidence>`; nunca se concatena al system prompt. Firecrawl v2 usa `checkPromptInjection`, `storeInCache:false` y `zeroDataRetention` configurable; la heurística local y el esquema estricto de Gemini son defensas adicionales.

Roadmap:

1. **Fase 1** — monorepo + contrato + tests (esta fase).
2. **Fase 2** — `supabase/migrations/001_initial_schema.sql` + `apps/api` (STT → Gemini Structured Outputs → Firecrawl con aislamiento anti-injection → SHA-256 → Storage → firma Anchor → TTS).
3. **Fase 3** — `apps/mobile` desde `npx solana-mobile@latest create` (nativo Expo, MWA real, Pollar con fallback MWA, foto+GPS, Solana Pay, Realtime) + APK EAS.
4. **Fase 4** — `apps/web` (`/pact/[id]`, `/demo-target`) y video final de **1:50**.
