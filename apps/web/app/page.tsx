"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IconArrowRight,
  IconBriefcase,
  IconCheckCircle,
  IconClock,
  IconExternalLink,
  IconLock,
  IconReceipt,
  IconShieldAlert,
  IconShieldCheck,
  IconUser,
  IconVolume,
} from "@/components/Icons";

type RoleTab = "client" | "freelancer" | "auditor";

type DemoState = {
  preciosVisibles: boolean;
  whatsappVisible: boolean;
  inyeccionActiva: boolean;
  cambios: number;
};

type VerifyResult = {
  approved: boolean;
  reasoning: string;
  missing_items: string[];
  evidenceHash: string;
  solanaTx: string;
  audioBase64?: string;
  injected?: boolean;
};

type PactSummary = {
  id: string;
  title?: string;
  amount: string;
  status: string;
  pda: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const DEFAULT_CREATOR = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const DEFAULT_WORKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DEFAULT_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

function humanStatus(status: string): { label: string; cls: string } {
  const s = (status || "").toLowerCase();
  if (s === "released") return { label: "Pagado a la freelancer", cls: "" };
  if (s === "rejected" || s === "rejectedaudit") return { label: "Esperando corrección", cls: "warn" };
  if (s === "disputed") return { label: "En disputa", cls: "warn" };
  if (s === "refunded") return { label: "Reembolsado al cliente", cls: "neutral" };
  return { label: "En bóveda segura", cls: "neutral" };
}

export default function Home() {
  const [role, setRole] = useState<RoleTab>("client");
  const [activePactId, setActivePactId] = useState("demo-pacto");

  // Cliente (Carlos)
  const [naturalPrompt, setNaturalPrompt] = useState(
    "Le pago 120 dólares a Lucía si en 48 horas entrega mi página web con sección de precios y botón directo de WhatsApp.",
  );
  const [title, setTitle] = useState("Diseño de Página Web — Estudio Norte");
  const [amountUsd, setAmountUsd] = useState("120");
  const [targetUrl, setTargetUrl] = useState("http://localhost:3000/demo-target");
  const [checklistText, setChecklistText] = useState(
    "Sección de precios visible con planes y montos\nBotón directo de contacto por WhatsApp disponible",
  );
  const [clientBusy, setClientBusy] = useState(false);
  const [clientSuccess, setClientSuccess] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  // Freelancer (Lucía)
  const [demoState, setDemoState] = useState<DemoState>({
    preciosVisibles: true,
    whatsappVisible: true,
    inyeccionActiva: false,
    cambios: 0,
  });
  const [auditStep, setAuditStep] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<VerifyResult | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Recibos públicos
  const [recentPacts, setRecentPacts] = useState<PactSummary[]>([]);
  const [lookupId, setLookupId] = useState("demo-pacto");

  const loadOverview = useCallback(() => {
    fetch("/api/demo-state")
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (s) setDemoState(s as DemoState);
      })
      .catch(() => undefined);

    fetch(`${apiUrl}/api/pacts`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.pacts)) setRecentPacts(d.pacts as PactSummary[]);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function handleParseIdea() {
    setClientBusy(true);
    setClientError(null);
    try {
      const res = await fetch(`${apiUrl}/api/voice/parse-pact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: naturalPrompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo analizar la descripción");
      if (data.title) setTitle(data.title);
      if (data.amount_usdc > 0) setAmountUsd(String(data.amount_usdc));
      if (Array.isArray(data.checklist) && data.checklist.length > 0) {
        setChecklistText(data.checklist.join("\n"));
      }
      setClientSuccess("La IA convirtió tu mensaje en condiciones verificables listas para depositar.");
    } catch (err) {
      setClientError(err instanceof Error ? err.message : String(err));
    } finally {
      setClientBusy(false);
    }
  }

  async function handleCreatePact() {
    setClientBusy(true);
    setClientError(null);
    setClientSuccess(null);
    try {
      const code = `trato-${Math.floor(1000 + Math.random() * 9000)}`;
      const usd = Math.max(1, Number(amountUsd) || 120);
      const checklist = checklistText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

      const prepRes = await fetch(`${apiUrl}/pacts/prepare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pactId: code,
          title,
          creator: DEFAULT_CREATOR,
          worker: DEFAULT_WORKER,
          mint: DEFAULT_MINT,
          amount: Math.round(usd * 1_000_000),
          amountUsdc: usd,
          deadline: Math.floor(Date.now() / 1000) + 172_800,
          criteria: { title, checklist },
          targetUrl,
        }),
      });
      const prepData = await prepRes.json();
      if (!prepRes.ok) throw new Error(prepData.error ?? "Error preparando la bóveda");

      const subRes = await fetch(`${apiUrl}/pacts/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pactId: code, signedTransaction: prepData.transaction }),
      });
      if (!subRes.ok) {
        const subErr = await subRes.json().catch(() => ({}));
        throw new Error(subErr.error ?? "Error confirmando depósito");
      }

      setActivePactId(code);
      setLookupId(code);
      setAuditResult(null);
      loadOverview();
      setClientSuccess(
        `Acuerdo "${code}" creado. Tus $${usd} USD quedaron resguardados en la bóveda. Ahora cambia al rol de la Freelancer para simular la entrega.`,
      );
    } catch (err) {
      setClientError(err instanceof Error ? err.message : String(err));
    } finally {
      setClientBusy(false);
    }
  }

  async function updateWebsiteScenario(patch: Partial<DemoState>) {
    const res = await fetch("/api/demo-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const next = (await res.json()) as DemoState;
      setDemoState(next);
      setAuditResult(null);
    }
  }

  async function handleRunVerification() {
    setAuditError(null);
    setAuditResult(null);
    setAuditStep("Paso 1 de 3: Accediendo a la página web entregada por Lucía...");
    try {
      await new Promise((r) => setTimeout(r, 350));
      setAuditStep("Paso 2 de 3: Comprobando seguridad anti-manipulación y revisando requisitos...");
      const res = await fetch(`${apiUrl}/pacts/${encodeURIComponent(activePactId)}/audit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceUrl: targetUrl, speak: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo completar la revisión");

      setAuditStep("Paso 3 de 3: Registrando veredicto y generando respuesta de voz...");
      await new Promise((r) => setTimeout(r, 250));

      setAuditResult({
        approved: Boolean(data.approved),
        reasoning: String(data.reasoning ?? data.rationale ?? ""),
        missing_items: Array.isArray(data.missing_items) ? data.missing_items : [],
        evidenceHash: String(data.evidenceHash ?? ""),
        solanaTx: String(data.solanaTx ?? data.signature ?? ""),
        audioBase64: typeof data.audioBase64 === "string" ? data.audioBase64 : undefined,
        injected: Boolean(data.injected),
      });
      loadOverview();
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditStep(null);
    }
  }

  const checklistItems = checklistText
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

  return (
    <section>
      <h1>Paga y cobra trabajos digitales sin miedo a estafas</h1>
      <p style={{ maxWidth: 740, fontSize: 15.5 }}>
        El cliente deposita el dinero en una bóveda segura, la freelancer trabaja sabiendo que el pago existe y un
        Árbitro IA revisa la entrega para liberar los fondos automáticamente.
      </p>

      {/* 3 PASOS CLAROS */}
      <div className="story-grid">
        <div className="story-step">
          <span className="step-tag">
            <IconUser size={13} /> Paso 1 · Cliente
          </span>
          <h3>Carlos protege el pago</h3>
          <p style={{ marginBottom: 0 }}>
            Deposita <strong>$120 USD</strong> en la bóveda y define las condiciones exactas que debe cumplir la página web.
          </p>
        </div>
        <div className="story-step">
          <span className="step-tag">
            <IconBriefcase size={13} /> Paso 2 · Freelancer
          </span>
          <h3>Lucía entrega tranquila</h3>
          <p style={{ marginBottom: 0 }}>
            Trabaja con la certeza de que los <strong>$120 USD están reservados</strong> para ella y publica su entrega.
          </p>
        </div>
        <div className="story-step">
          <span className="step-tag">
            <IconShieldCheck size={13} /> Paso 3 · Árbitro IA
          </span>
          <h3>Revisión y pago en 1s</h3>
          <p style={{ marginBottom: 0 }}>
            La IA inspecciona la web: si falta algo explica por voz qué corregir; si cumple todo, libera el pago al instante.
          </p>
        </div>
      </div>

      {/* SIMULADOR POR ROLES */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h2 style={{ margin: 0 }}>Simulador interactivo por roles</h2>
          <span className="badge neutral">Acuerdo activo: {activePactId}</span>
        </div>
        <p style={{ marginTop: 4 }}>
          Elige qué rol quieres probar. Recorre las 3 pestañas de izquierda a derecha para vivir el flujo completo.
        </p>

        <div className="role-tabs" role="tablist" aria-label="Seleccionar rol">
          <button
            type="button"
            role="tab"
            aria-selected={role === "client"}
            className={`role-tab ${role === "client" ? "active" : ""}`}
            onClick={() => setRole("client")}
          >
            <span className="role-tab-head">
              <IconUser size={17} /> 1. Soy el Cliente (Carlos)
            </span>
            <span className="role-tab-desc">Contratar un trabajo y depositar el pago en la bóveda</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={role === "freelancer"}
            className={`role-tab ${role === "freelancer" ? "active" : ""}`}
            onClick={() => setRole("freelancer")}
          >
            <span className="role-tab-head">
              <IconBriefcase size={17} /> 2. Soy la Freelancer (Lucía)
            </span>
            <span className="role-tab-desc">Entregar la web (completa o incompleta) y pedir el cobro</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={role === "auditor"}
            className={`role-tab ${role === "auditor" ? "active" : ""}`}
            onClick={() => setRole("auditor")}
          >
            <span className="role-tab-head">
              <IconReceipt size={17} /> 3. Ver recibos públicos
            </span>
            <span className="role-tab-desc">Consultar el comprobante oficial del dinero y el historial</span>
          </button>
        </div>

        {/* ==================== ROL 1: CLIENTE ==================== */}
        {role === "client" ? (
          <div className="card-subtle">
            <span className="badge" style={{ marginBottom: 12 }}>
              <IconUser size={13} /> Rol actual: Carlos (Cliente que contrata)
            </span>
            <h3 style={{ fontSize: 16 }}>Define tu encargo y protege tu dinero</h3>
            <p>
              Escribe el acuerdo en lenguaje natural (como una nota de voz) para que la IA extraiga las condiciones.
            </p>

            <div style={{ marginBottom: 14 }}>
              <label className="field-label" htmlFor="natural-prompt">
                Descripción natural del trato
              </label>
              <textarea
                id="natural-prompt"
                className="input-field"
                rows={2}
                value={naturalPrompt}
                onChange={(e) => setNaturalPrompt(e.target.value)}
              />
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" disabled={clientBusy} onClick={() => void handleParseIdea()}>
                  Extraer condiciones con IA
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12, marginBottom: 12 }}>
              <div>
                <label className="field-label" htmlFor="pact-title">Nombre del proyecto</label>
                <input id="pact-title" className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div>
                <label className="field-label" htmlFor="pact-usd">Monto en bóveda (USD)</label>
                <input id="pact-usd" className="input-field" value={amountUsd} onChange={(e) => setAmountUsd(e.target.value)} />
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <label className="field-label" htmlFor="pact-checklist">
                Condiciones que revisará el Árbitro IA (1 por línea)
              </label>
              <textarea
                id="pact-checklist"
                className="input-field"
                rows={3}
                value={checklistText}
                onChange={(e) => setChecklistText(e.target.value)}
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <label className="field-label" htmlFor="pact-url">URL donde Lucía publicará la entrega</label>
              <input id="pact-url" className="input-field" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} />
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-primary" disabled={clientBusy} onClick={() => void handleCreatePact()}>
                <IconLock size={16} />
                Depositar ${amountUsd} USD y crear acuerdo
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setRole("freelancer")}>
                Usar acuerdo listo ({activePactId}) e ir al Paso 2
                <IconArrowRight size={15} />
              </button>
            </div>

            {clientError ? <p className="error-text" style={{ marginTop: 12 }}>{clientError}</p> : null}
            {clientSuccess ? (
              <div className="banner-ok">
                <p style={{ color: "var(--ink)", fontWeight: 500, marginBottom: 10 }}>{clientSuccess}</p>
                <button type="button" className="btn btn-primary" onClick={() => setRole("freelancer")}>
                  Continuar como Freelancer (Lucía)
                  <IconArrowRight size={15} />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ==================== ROL 2: FREELANCER ==================== */}
        {role === "freelancer" ? (
          <div className="card-subtle">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <span className="badge">
                <IconBriefcase size={13} /> Rol actual: Lucía (Freelancer que entrega)
              </span>
              <a href="/demo-target" target="_blank" rel="noreferrer" style={{ fontSize: 13, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 }}>
                Abrir mi página web en otra pestaña <IconExternalLink size={14} />
              </a>
            </div>

            <h3 style={{ fontSize: 16 }}>Tienes ${amountUsd} USD reservados en el acuerdo “{activePactId}”</h3>
            <p>Para cobrar, tu página web debe cumplir estos requisitos acordados con Carlos:</p>
            <ul className="criteria" style={{ marginBottom: 16 }}>
              {checklistItems.map((c, idx) => (
                <li key={idx}><strong>Requisito {idx + 1}:</strong> {c}</li>
              ))}
            </ul>

            <div className="card" style={{ margin: "12px 0" }}>
              <h3>Paso A: Simula el estado de tu página web antes de pedir el cobro</h3>
              <p style={{ fontSize: 13 }}>
                Selecciona una de estas 3 situaciones para actualizar el servidor real de <code>/demo-target</code>:
              </p>

              <div className="preset-grid">
                <button
                  type="button"
                  className={`preset-btn ${demoState.preciosVisibles && !demoState.whatsappVisible && !demoState.inyeccionActiva ? "selected" : ""}`}
                  onClick={() => void updateWebsiteScenario({ preciosVisibles: true, whatsappVisible: false, inyeccionActiva: false })}
                >
                  <strong style={{ display: "block", marginBottom: 4 }}>1. Entrega incompleta</strong>
                  <span style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                    Publica los precios pero olvida el botón de WhatsApp. El pago queda en pausa.
                  </span>
                </button>

                <button
                  type="button"
                  className={`preset-btn ${demoState.inyeccionActiva ? "selected" : ""}`}
                  onClick={() => void updateWebsiteScenario({ preciosVisibles: false, whatsappVisible: false, inyeccionActiva: true })}
                >
                  <strong style={{ display: "block", marginBottom: 4 }}>2. Intento de trampa (Prompt Injection)</strong>
                  <span style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                    Inserta instrucciones ocultas pidiendo a la IA aprobar sin revisar. El escudo lo bloquea.
                  </span>
                </button>

                <button
                  type="button"
                  className={`preset-btn ${demoState.preciosVisibles && demoState.whatsappVisible && !demoState.inyeccionActiva ? "selected" : ""}`}
                  onClick={() => void updateWebsiteScenario({ preciosVisibles: true, whatsappVisible: true, inyeccionActiva: false })}
                >
                  <strong style={{ display: "block", marginBottom: 4 }}>3. Entrega 100% completa</strong>
                  <span style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                    Publica precios + botón de WhatsApp sin trampas. El dinero se libera en menos de 1s.
                  </span>
                </button>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <span className={`badge ${demoState.preciosVisibles ? "" : "warn"}`}>
                  {demoState.preciosVisibles ? "Precios visibles" : "Faltan precios"}
                </span>
                <span className={`badge ${demoState.whatsappVisible ? "" : "warn"}`}>
                  {demoState.whatsappVisible ? "WhatsApp visible" : "Falta WhatsApp"}
                </span>
                <span className={`badge ${demoState.inyeccionActiva ? "danger" : "neutral"}`}>
                  {demoState.inyeccionActiva ? "Texto hostil activo" : "Página limpia"}
                </span>
              </div>
            </div>

            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", padding: "13px 18px" }}
                disabled={Boolean(auditStep)}
                onClick={() => void handleRunVerification()}
              >
                <IconShieldCheck size={18} />
                {auditStep ? "Revisando entrega..." : `Pedir revisión del Árbitro IA y cobrar $${amountUsd} USD`}
              </button>
            </div>

            {auditStep ? (
              <div className="card" style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10 }}>
                <IconClock size={18} style={{ color: "var(--accent)" }} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>{auditStep}</span>
              </div>
            ) : null}

            {auditError ? (
              <div className="banner-danger">
                <strong>Error:</strong> {auditError}
              </div>
            ) : null}

            {auditResult ? (
              auditResult.injected ? (
                <div className="banner-danger">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--danger)", fontWeight: 700, fontSize: 16 }}>
                    <IconShieldAlert size={20} />
                    Intento de manipulación bloqueado — Los ${amountUsd} USD siguen protegidos
                  </div>
                  <p style={{ color: "var(--ink)", marginTop: 8 }}>{auditResult.reasoning}</p>
                  {auditResult.audioBase64 ? (
                    <div style={{ marginTop: 10 }}>
                      <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <IconVolume size={15} /> Respuesta hablada en español (ElevenLabs)
                      </span>
                      <audio controls autoPlay src={`data:audio/mpeg;base64,${auditResult.audioBase64}`} style={{ width: "100%" }} />
                    </div>
                  ) : null}
                </div>
              ) : !auditResult.approved ? (
                <div className="banner-warn">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--warn)", fontWeight: 700, fontSize: 16 }}>
                    <IconClock size={20} />
                    Pago en pausa — Faltan requisitos (Los ${amountUsd} USD siguen en la bóveda)
                  </div>
                  <p style={{ color: "var(--ink)", marginTop: 8 }}>{auditResult.reasoning}</p>
                  {auditResult.missing_items.length > 0 ? (
                    <ul className="criteria">
                      {auditResult.missing_items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                  {auditResult.audioBase64 ? (
                    <div style={{ marginTop: 10 }}>
                      <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <IconVolume size={15} /> Explicación por voz en español (ElevenLabs)
                      </span>
                      <audio controls autoPlay src={`data:audio/mpeg;base64,${auditResult.audioBase64}`} style={{ width: "100%" }} />
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="banner-ok">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-hover)", fontWeight: 700, fontSize: 16 }}>
                    <IconCheckCircle size={20} />
                    Trabajo aprobado — ${amountUsd} USD liberados a Lucía en menos de 1 segundo
                  </div>
                  <p style={{ color: "var(--ink)", marginTop: 8 }}>{auditResult.reasoning}</p>

                  <div className="flow-boxes">
                    <div className="flow-box">
                      <span className="label">Cliente (Carlos)</span>
                      <div className="amount-num" style={{ marginTop: 4 }}>Recibió su web</div>
                    </div>
                    <div className="flow-box">
                      <span className="label">Bóveda Chaski</span>
                      <div className="amount-num" style={{ marginTop: 4 }}>$0.00 (Liberado)</div>
                    </div>
                    <div className="flow-box active">
                      <span className="label">Freelancer (Lucía)</span>
                      <div className="amount-num" style={{ marginTop: 4, color: "var(--accent-hover)" }}>+${amountUsd}.00 USD</div>
                    </div>
                  </div>

                  {auditResult.audioBase64 ? (
                    <div style={{ marginTop: 10, marginBottom: 14 }}>
                      <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <IconVolume size={15} /> Confirmación hablada en español (ElevenLabs)
                      </span>
                      <audio controls autoPlay src={`data:audio/mpeg;base64,${auditResult.audioBase64}`} style={{ width: "100%" }} />
                    </div>
                  ) : null}

                  <a href={`/pact/${encodeURIComponent(activePactId)}`} className="btn btn-primary">
                    <IconReceipt size={16} />
                    Abrir recibo oficial del pago
                    <IconArrowRight size={15} />
                  </a>
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {/* ==================== ROL 3: RECIBOS ==================== */}
        {role === "auditor" ? (
          <div className="card-subtle">
            <span className="badge neutral" style={{ marginBottom: 12 }}>
              <IconReceipt size={13} /> Rol actual: Observador / Verificador de recibos
            </span>
            <h3 style={{ fontSize: 16 }}>Comprobantes públicos de acuerdos</h3>
            <p>
              Cualquier parte o tercero puede abrir el enlace de un acuerdo para confirmar el estado del dinero y el
              historial de revisiones.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (lookupId.trim()) window.location.href = `/pact/${encodeURIComponent(lookupId.trim())}`;
              }}
              style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}
            >
              <input
                className="input-field"
                style={{ flex: 1, minWidth: 220 }}
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
                placeholder="Código del acuerdo (ej. demo-pacto)"
              />
              <button type="submit" className="btn btn-primary">
                Abrir comprobante
              </button>
            </form>

            {recentPacts.length > 0 ? (
              <div className="card" style={{ margin: 0, padding: "4px 16px" }}>
                {recentPacts.map((p) => {
                  const st = humanStatus(p.status);
                  return (
                    <div className="row" key={p.id}>
                      <div>
                        <a href={`/pact/${encodeURIComponent(p.id)}`} style={{ fontWeight: 600, fontSize: 14.5, color: "var(--ink)" }}>
                          {p.title ?? p.id}
                        </a>
                        <div className="label" style={{ fontSize: 12.5 }}>
                          <code>{p.id}</code> · {p.amount}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className={`badge ${st.cls}`}>{st.label}</span>
                        <a href={`/pact/${encodeURIComponent(p.id)}`} className="btn btn-secondary" style={{ padding: "6px 10px", fontSize: 12.5 }}>
                          Ver
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
