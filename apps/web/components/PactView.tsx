"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IconBriefcase,
  IconCheckCircle,
  IconClock,
  IconExternalLink,
  IconLock,
  IconReceipt,
  IconRefresh,
  IconShieldAlert,
  IconShieldCheck,
  IconUser,
  IconVolume,
} from "@/components/Icons";
import RequireAuth from "@/components/RequireAuth";
import { type AuthSession } from "@/lib/auth";

type Evidence = {
  id?: string;
  source_url?: string;
  snapshot_sha256?: string;
  verdict?: string;
  rationale?: string;
  missing_items?: string[];
  injected?: boolean;
  created_at?: string;
};

type PactResponse = {
  pact: {
    id: string;
    title?: string;
    pda: string;
    status: string;
    audit_verdict: string | null;
    amount: string;
    creator_wallet?: string;
    worker_wallet?: string;
    deadline: string;
    criteria_hash?: string;
    evidence_hash?: string | null;
    signature?: string | null;
    source_url?: string | null;
    criteria_json?: { checklist?: string[] };
  };
  evidence: Evidence[];
  snapshotUrl: string | null;
};

type OnchainResponse = {
  pda?: string;
  status?: string;
  evidenceHash?: string | null;
  criteriaHash?: string | null;
  vault?: string | null;
  signature?: string | null;
  hashValid?: boolean | null;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

function explorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`;
}

function explorerTxUrl(sig: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;
}

function shortAddr(addr?: string | null): string {
  if (!addr || addr.length < 12) return addr ?? "—";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export default function PactView({ id }: { id: string }) {
  return (
    <RequireAuth>
      {(session) => <AuthenticatedPactView id={id} session={session} />}
    </RequireAuth>
  );
}

function AuthenticatedPactView({ id, session }: { id: string; session: AuthSession }) {
  const [data, setData] = useState<PactResponse | null>(null);
  const [onchain, setOnchain] = useState<OnchainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [botStep, setBotStep] = useState<string | null>(null);
  const [liveAudio, setLiveAudio] = useState<string | null>(null);
  const [overrideUrl, setOverrideUrl] = useState<string>("");

  const refresh = useCallback(() => {
    const controller = new AbortController();
    const encodedId = encodeURIComponent(id);
    setError(null);

    fetch(`${apiUrl}/pacts/${encodedId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`No se encontró el pedido (${response.status})`);
        return (await response.json()) as PactResponse;
      })
      .then((res) => {
        setData(res);
        setOverrideUrl((prev) => prev || res.pact.source_url || "http://localhost:3000/demo-target");
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "No se pudo consultar el pedido");
      });

    fetch(`${apiUrl}/api/pacts/${encodedId}/onchain`, { signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as OnchainResponse) : null))
      .then((res) => {
        if (res) setOnchain(res);
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    return refresh();
  }, [refresh]);

  async function runBotVerification() {
    setLiveAudio(null);
    setBotStep("1/3 · Bot Verificador IA entrando a la URL de entrega...");
    try {
      await new Promise((r) => setTimeout(r, 350));
      setBotStep("2/3 · Escaneando contenido y evaluando requisitos contra el contrato...");
      const res = await fetch(`${apiUrl}/api/pacts/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pactId: id,
          overrideUrl: overrideUrl.trim() || undefined,
        }),
      });
      const body = await res.json();
      setBotStep("3/3 · Guardando veredicto SHA-256 y generando respuesta por voz...");
      if (typeof body?.audioBase64 === "string") setLiveAudio(body.audioBase64);
      refresh();
    } finally {
      setBotStep(null);
    }
  }

  if (error) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>No encontramos el pedido “{id}”</h2>
        <p className="error-text">{error}</p>
        <a href="/" className="btn btn-primary">Volver a Mi Panel</a>
      </div>
    );
  }
  if (!data) return <p className="loading">Cargando detalle del pedido y recibo oficial {id}…</p>;

  const { pact, evidence, snapshotUrl } = data;
  const latest = evidence[0];
  const hashVerified = onchain?.hashValid === true;
  const pda = onchain?.pda ?? pact.pda;
  const txSig = onchain?.signature ?? pact.signature ?? null;
  const checklist = Array.isArray(pact.criteria_json?.checklist) ? pact.criteria_json!.checklist : [];

  const statusLower = (onchain?.status ?? pact.status ?? "").toLowerCase();
  const isReleased = statusLower === "released";
  const isRejected = statusLower.includes("reject") || pact.audit_verdict === "rejected";
  const isFreelancer = session?.account_role === "freelancer";
  const isCompany = session?.account_role === "company";

  return (
    <section>
      {/* CABECERA CONTEXTUAL */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="badge neutral">
            <IconReceipt size={13} /> Recibo Oficial del Pedido
          </span>
          {session ? (
            <span className="badge">
              {isFreelancer ? <IconBriefcase size={13} /> : <IconUser size={13} />}
              Viendo como: {isFreelancer ? "Freelancer" : "Empresa Contratante"}
            </span>
          ) : null}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <a href="/" className="btn btn-secondary" style={{ padding: "7px 12px", fontSize: 13 }}>
            Volver a Mi Panel
          </a>
          <button type="button" className="btn btn-secondary" style={{ padding: "7px 12px", fontSize: 13 }} onClick={() => refresh()}>
            <IconRefresh size={14} /> Actualizar
          </button>
        </div>
      </div>

      <h1>{pact.title ?? `Pedido ${pact.id}`}</h1>
      <p>
        Código del pedido: <code>{pact.id}</code> · Fecha límite:{" "}
        <strong>{new Date(pact.deadline).toLocaleString()}</strong>
      </p>

      {/* ESTADO DEL PAGO */}
      {isReleased ? (
        <div className="banner-ok">
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-hover)", fontWeight: 700, fontSize: 17 }}>
            <IconCheckCircle size={20} /> Pago liberado y completado ({pact.amount})
          </div>
          <p style={{ color: "var(--ink)", margin: "6px 0 0" }}>
            El Bot Verificador IA comprobó que la entrega cumple todas las condiciones y transfirió automáticamente el
            pago desde la bóveda al freelancer.
          </p>
        </div>
      ) : isRejected ? (
        <div className="banner-warn">
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--warn)", fontWeight: 700, fontSize: 17 }}>
            <IconClock size={20} /> Entrega con observaciones del Bot IA — {pact.amount} siguen seguros en bóveda
          </div>
          <p style={{ color: "var(--ink)", margin: "6px 0 0" }}>
            {isFreelancer
              ? "El Bot Verificador IA detectó puntos faltantes o anomalías. Corrige tu web y vuelve a enviar la entrega abajo."
              : "Tu dinero sigue protegido en la bóveda. El freelancer fue notificado por voz de lo que debe corregir."}
          </p>
        </div>
      ) : (
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 17 }}>
            <IconLock size={20} style={{ color: "var(--accent)" }} /> {pact.amount} protegidos en la bóveda
          </div>
          <p style={{ margin: "6px 0 0" }}>
            {isFreelancer
              ? "La empresa ya reservó el pago. Cuando termines tu entrega, envíala al Bot Verificador IA abajo para cobrar al instante."
              : "Tu pago está bloqueado en custodia segura esperando la entrega del freelancer y la validación del Bot IA."}
          </p>
        </div>
      )}

      {/* MÓDULO DE ACCIÓN DEL FREELANCER O EMPRESA DENTRO DEL PEDIDO */}
      {!isReleased ? (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>
              {isFreelancer ? "Entregar trabajo al Bot Verificador IA" : "Panel del Bot Verificador IA"}
            </h2>
            <a href="/demo-target" target="_blank" rel="noreferrer" className="btn btn-secondary" style={{ padding: "6px 12px", fontSize: 12.5 }}>
              {isFreelancer ? "Editar / ver mi web de entrega" : "Ver web objetivo entregada"} <IconExternalLink size={13} />
            </a>
          </div>

          <p style={{ fontSize: 13.5 }}>
            {isFreelancer
              ? "Verifica que tu página web esté publicada con todas las condiciones y solicita al Bot IA que audite la URL para liberar tu pago:"
              : isCompany
                ? "El freelancer puede solicitar aquí la revisión automática, o puedes disparar una verificación manual en vivo sobre la URL:"
                : "Inicia la revisión en vivo del Bot Verificador IA sobre la URL entregada:"}
          </p>

          <div style={{ marginBottom: 12 }}>
            <label className="field-label" htmlFor="delivery-url">URL de entrega auditada por el Bot</label>
            <input
              id="delivery-url"
              className="input-field"
              value={overrideUrl}
              onChange={(e) => setOverrideUrl(e.target.value)}
            />
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={Boolean(botStep)}
            onClick={() => void runBotVerification()}
          >
            <IconShieldCheck size={17} />
            {botStep
              ? "Bot Verificador IA trabajando..."
              : isFreelancer
                ? `Enviar entrega al Bot IA y cobrar ${pact.amount}`
                : "Ejecutar revisión del Bot Verificador IA ahora"}
          </button>

          {botStep ? (
            <div className="card-subtle" style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10 }}>
              <IconClock size={17} style={{ color: "var(--accent)" }} />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>{botStep}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {liveAudio ? (
        <div className="card">
          <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <IconVolume size={15} /> Dictamen hablado del Bot Verificador IA (ElevenLabs)
          </span>
          <audio controls autoPlay src={`data:audio/mpeg;base64,${liveAudio}`} style={{ width: "100%" }} />
        </div>
      ) : null}

      {/* FLUJO DEL DINERO */}
      <h2>¿Dónde está el dinero en este pedido?</h2>
      <div className="flow-boxes">
        <div className="flow-box">
          <span className="label">1. Empresa Contratante</span>
          <div className="amount-num" style={{ marginTop: 4 }}>Depositó {pact.amount}</div>
          <div className="label" style={{ fontSize: 12, marginTop: 4 }}>Cuenta: {shortAddr(pact.creator_wallet)}</div>
        </div>
        <div className={`flow-box ${!isReleased ? "active" : ""}`}>
          <span className="label">2. Bóveda Segura Chaski</span>
          <div className="amount-num" style={{ marginTop: 4, color: !isReleased ? "var(--accent-hover)" : "var(--ink-muted)" }}>
            {isReleased ? "$0.00 (Liberado)" : `${pact.amount} protegidos`}
          </div>
          <div className="label" style={{ fontSize: 12, marginTop: 4 }}>Custodia inmutable</div>
        </div>
        <div className={`flow-box ${isReleased ? "active" : ""}`}>
          <span className="label">3. Freelancer</span>
          <div className="amount-num" style={{ marginTop: 4, color: isReleased ? "var(--accent-hover)" : "var(--ink-muted)" }}>
            {isReleased ? `+${pact.amount} acreditados` : "Cobra al aprobar el Bot IA"}
          </div>
          <div className="label" style={{ fontSize: 12, marginTop: 4 }}>Cuenta: {shortAddr(pact.worker_wallet)}</div>
        </div>
      </div>

      {/* CONDICIONES */}
      {checklist.length > 0 ? (
        <>
          <h2>Condiciones acordadas del pedido</h2>
          <div className="card">
            <ul className="criteria" style={{ margin: 0 }}>
              {checklist.map((item, idx) => (
                <li key={idx}><strong>Condición {idx + 1}:</strong> {item}</li>
              ))}
            </ul>
          </div>
        </>
      ) : null}

      {/* DICTAMEN DEL BOT */}
      <h2>Última verificación del Bot IA</h2>
      {latest ? (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <strong>Dictamen automático</strong>
            <span className={`badge ${latest.verdict === "approved" ? "" : latest.injected ? "danger" : "warn"}`}>
              {latest.injected ? (
                <>
                  <IconShieldAlert size={13} /> Trampa bloqueada
                </>
              ) : latest.verdict === "approved" ? (
                <>
                  <IconCheckCircle size={13} /> Aprobado
                </>
              ) : (
                <>
                  <IconClock size={13} /> Falta corregir
                </>
              )}
            </span>
          </div>
          <p style={{ color: "var(--ink)", margin: "6px 0" }}>{latest.rationale}</p>
          {Array.isArray(latest.missing_items) && latest.missing_items.length > 0 ? (
            <ul className="criteria">
              {latest.missing_items.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          ) : null}
        </div>
      ) : (
        <div className="card">
          <p style={{ margin: 0 }}>Aún no se ha ejecutado ninguna verificación del Bot IA en este pedido.</p>
        </div>
      )}

      {/* HISTORIAL */}
      {evidence.length > 1 ? (
        <>
          <h2>Historial de revisiones del Bot IA ({evidence.length})</h2>
          <div className="card" style={{ padding: "6px 18px" }}>
            {evidence.map((run, idx) => (
              <div className="row" key={run.id ?? idx} style={{ alignItems: "flex-start" }}>
                <div>
                  <strong style={{ fontSize: 13.5 }}>
                    Revisión #{evidence.length - idx}{" "}
                    <span className="label" style={{ fontWeight: 400 }}>
                      ({run.created_at ? new Date(run.created_at).toLocaleTimeString() : ""})
                    </span>
                  </strong>
                  {run.rationale ? <p style={{ margin: "4px 0 0", fontSize: 13 }}>{run.rationale}</p> : null}
                </div>
                <span className={`badge ${run.verdict === "approved" ? "" : run.injected ? "danger" : "warn"}`}>
                  {run.injected ? "Trampa bloqueada" : run.verdict === "approved" ? "Aprobado" : "Incompleto"}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {/* PRUEBA TÉCNICA BLOCKCHAIN (COLAPSABLE) */}
      <details className="tech-drawer">
        <summary>
          <IconLock size={15} />
          Ver prueba criptográfica en Blockchain Solana y SHA-256 (Modo Técnico / Jurado)
          {hashVerified ? <span className="badge" style={{ marginLeft: "auto" }}>SHA-256 verificado</span> : null}
        </summary>
        <div style={{ marginTop: 14 }}>
          <div className="row">
            <span className="label">Dirección Bóveda PDA (Solana)</span>
            <span className="value"><a href={explorerAddressUrl(pda)} target="_blank" rel="noreferrer">{pda}</a></span>
          </div>
          {onchain?.vault ? (
            <div className="row">
              <span className="label">Cuenta SPL Token USDC (Vault ATA)</span>
              <span className="value"><a href={explorerAddressUrl(onchain.vault)} target="_blank" rel="noreferrer">{onchain.vault}</a></span>
            </div>
          ) : null}
          <div className="row">
            <span className="label">SHA-256 de condiciones (On-Chain)</span>
            <span className="value">{onchain?.criteriaHash ?? pact.criteria_hash ?? "—"}</span>
          </div>
          <div className="row">
            <span className="label">SHA-256 de evidencia + veredicto (On-Chain)</span>
            <span className="value">{onchain?.evidenceHash ?? pact.evidence_hash ?? "—"}</span>
          </div>
          <div className="row">
            <span className="label">Integridad Snapshot ↔ Blockchain</span>
            <span className="value">{hashVerified ? "Verificado bit a bit" : "Pendiente"}</span>
          </div>
          <div className="row">
            <span className="label">Transacción en Solana</span>
            <span className="value">{txSig ? <a href={explorerTxUrl(txSig)} target="_blank" rel="noreferrer">{txSig}</a> : "—"}</span>
          </div>
          {snapshotUrl ? (
            <p style={{ marginTop: 12, marginBottom: 0 }}>
              <a href={snapshotUrl} target="_blank" rel="noreferrer">Inspeccionar snapshot firmado</a>
            </p>
          ) : null}
        </div>
      </details>
    </section>
  );
}
