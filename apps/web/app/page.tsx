"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IconArrowRight,
  IconBriefcase,
  IconCheckCircle,
  IconExternalLink,
  IconLock,
  IconShieldCheck,
  IconUser,
} from "@/components/Icons";
import RequireAuth from "@/components/RequireAuth";
import { type AuthSession } from "@/lib/auth";

type PactSummary = {
  id: string;
  title?: string;
  amount: string;
  amount_usdc?: string;
  status: string;
  audit_verdict?: string | null;
  pda: string;
  source_url?: string | null;
  deadline?: string;
  criteria_json?: { checklist?: string[] };
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const DEFAULT_CREATOR = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const DEFAULT_WORKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DEFAULT_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

function humanStatus(status: string): { label: string; cls: string } {
  const s = (status || "").toLowerCase();
  if (s === "released") return { label: "Pagado al freelancer", cls: "" };
  if (s === "rejected" || s === "rejectedaudit") return { label: "Observado por Bot IA", cls: "warn" };
  if (s === "disputed") return { label: "En disputa", cls: "warn" };
  if (s === "refunded") return { label: "Reembolsado", cls: "neutral" };
  return { label: "En bóveda segura", cls: "neutral" };
}

export default function Home() {
  return (
    <RequireAuth>
      {(session) => <AuthenticatedPortal session={session} />}
    </RequireAuth>
  );
}

function AuthenticatedPortal({ session }: { session: AuthSession }) {
  const [pacts, setPacts] = useState<PactSummary[]>([]);

  // Formulario de Empresa Contratante: Crear nuevo pedido
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [naturalPrompt, setNaturalPrompt] = useState(
    "Necesito una landing page profesional con sección de precios y botón directo a WhatsApp por 120 dólares en 48 horas.",
  );
  const [title, setTitle] = useState("Landing Page Comercial — Estudio Norte");
  const [amountUsd, setAmountUsd] = useState("120");
  const [targetUrl, setTargetUrl] = useState("http://localhost:3000/demo-target");
  const [checklistText, setChecklistText] = useState(
    "Sección de precios visible con planes y montos\nBotón directo de contacto por WhatsApp disponible",
  );
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadPacts = useCallback(() => {
    fetch(`${apiUrl}/api/pacts`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.pacts)) setPacts(d.pacts as PactSummary[]);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadPacts();
  }, [loadPacts]);

  async function handleParseIdea() {
    setBusy(true);
    setFormError(null);
    try {
      const res = await fetch(`${apiUrl}/api/voice/parse-pact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: naturalPrompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo analizar el encargo");
      if (data.title) setTitle(data.title);
      if (data.amount_usdc > 0) setAmountUsd(String(data.amount_usdc));
      if (Array.isArray(data.checklist) && data.checklist.length > 0) {
        setChecklistText(data.checklist.join("\n"));
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOrder() {
    setBusy(true);
    setFormError(null);
    try {
      const code = `ped-${Math.floor(1000 + Math.random() * 9000)}`;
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
      if (!prepRes.ok) throw new Error(prepData.error ?? "Error creando bóveda del pedido");

      const subRes = await fetch(`${apiUrl}/pacts/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pactId: code, signedTransaction: prepData.transaction }),
      });
      if (!subRes.ok) throw new Error("No se pudo confirmar el depósito del pedido");

      // Redirige directamente al pedido recién creado para ver el estado y recibo oficial
      window.location.href = `/pact/${encodeURIComponent(code)}`;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const isCompany = session.account_role === "company";
  const displayName = session.profile?.full_name || session.user.email || "Usuario";

  const activeCount = pacts.filter((p) => p.status !== "released" && p.status !== "refunded").length;
  const releasedCount = pacts.filter((p) => p.status === "released").length;
  const totalInVault = pacts
    .filter((p) => p.status !== "released" && p.status !== "refunded")
    .reduce((acc, p) => acc + (parseFloat(p.amount) || 0), 0);

  // =========================================================================
  // VISTA 1: PORTAL DE EMPRESA CONTRATANTE
  // =========================================================================
  if (isCompany) {
    return (
      <section>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <span className="badge">
              <IconUser size={13} /> Portal de Empresa Contratante
            </span>
            <h1 style={{ marginTop: 8 }}>Hola, {displayName}</h1>
            <p>Administra tus pedidos contratados, protege los fondos y revisa los dictámenes del Bot IA.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
            <IconLock size={16} />
            {showCreateForm ? "Cerrar formulario" : "Nuevo pedido protegido"}
          </button>
        </div>

        {/* MÉTRICAS DE EMPRESA */}
        <div className="flow-boxes">
          <div className="flow-box">
            <span className="label">Pedidos en curso</span>
            <div className="amount-num" style={{ marginTop: 4 }}>{activeCount} pedidos</div>
          </div>
          <div className="flow-box active">
            <span className="label">Capital protegido en bóveda</span>
            <div className="amount-num" style={{ marginTop: 4, color: "var(--accent-hover)" }}>
              ${totalInVault.toFixed(2)} USD
            </div>
          </div>
          <div className="flow-box">
            <span className="label">Pedidos completados y pagados</span>
            <div className="amount-num" style={{ marginTop: 4 }}>{releasedCount} completados</div>
          </div>
        </div>

        {/* CREAR NUEVO PEDIDO */}
        {showCreateForm ? (
          <div className="card">
            <h2 style={{ marginTop: 0 }}>Crear nuevo pedido y depositar en bóveda</h2>
            <div style={{ marginBottom: 12 }}>
              <label className="field-label">Describe qué necesitas (la IA arma los requisitos por ti)</label>
              <textarea
                className="input-field"
                rows={2}
                value={naturalPrompt}
                onChange={(e) => setNaturalPrompt(e.target.value)}
              />
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void handleParseIdea()}>
                  Extraer condiciones con IA
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12, marginBottom: 12 }}>
              <div>
                <label className="field-label">Título del pedido</label>
                <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div>
                <label className="field-label">Pago a proteger (USD)</label>
                <input className="input-field" value={amountUsd} onChange={(e) => setAmountUsd(e.target.value)} />
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <label className="field-label">Condiciones obligatorias que verificará el Bot IA (1 por línea)</label>
              <textarea
                className="input-field"
                rows={3}
                value={checklistText}
                onChange={(e) => setChecklistText(e.target.value)}
              />
            </div>

            <div style={{ marginBottom: 14 }}>
              <label className="field-label">URL donde el freelancer entregará el trabajo</label>
              <input className="input-field" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} />
            </div>

            {formError ? <p className="error-text">{formError}</p> : null}

            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleCreateOrder()}>
              <IconLock size={16} />
              {busy ? "Creando pedido..." : `Depositar $${amountUsd} USD y publicar pedido`}
            </button>
          </div>
        ) : null}

        {/* LISTA DE PEDIDOS DE LA EMPRESA */}
        <h2>Mis Pedidos Contratados</h2>
        {pacts.length === 0 ? (
          <div className="card">
            <p style={{ margin: 0 }}>Aún no tienes pedidos creados. Haz clic en “Nuevo pedido protegido” arriba.</p>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {pacts.map((p) => {
              const st = humanStatus(p.status);
              return (
                <div className="card" key={p.id} style={{ margin: 0, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 16 }}>{p.title ?? p.id}</strong>
                      <span className={`badge ${st.cls}`}>{st.label}</span>
                    </div>
                    <div className="label" style={{ marginTop: 4 }}>
                      Código: <code>{p.id}</code> · Monto en acuerdo: <strong>{p.amount}</strong>
                    </div>
                  </div>
                  <a href={`/pact/${encodeURIComponent(p.id)}`} className="btn btn-primary">
                    Entrar al pedido y ver Bot IA <IconArrowRight size={15} />
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // VISTA 2: PORTAL DEL FREELANCER (PROVEEDOR)
  // =========================================================================
  return (
    <section>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <span className="badge">
            <IconBriefcase size={13} /> Portal de Freelancer
          </span>
          <h1 style={{ marginTop: 8 }}>Hola, {displayName}</h1>
          <p>Revisa los pedidos con pago ya garantizado en bóveda. Entra a un pedido para entregar tu trabajo y cobrar con el Bot IA.</p>
        </div>
        <a href="/demo-target" className="btn btn-secondary">
          Configurar mi web de entrega <IconExternalLink size={14} />
        </a>
      </div>

      {/* MÉTRICAS DE FREELANCER */}
      <div className="flow-boxes">
        <div className="flow-box active">
          <span className="label">Disponible por cobrar (en bóveda)</span>
          <div className="amount-num" style={{ marginTop: 4, color: "var(--accent-hover)" }}>
            ${totalInVault.toFixed(2)} USD
          </div>
        </div>
        <div className="flow-box">
          <span className="label">Trabajos pendientes de entrega</span>
          <div className="amount-num" style={{ marginTop: 4 }}>{activeCount} pedidos</div>
        </div>
        <div className="flow-box">
          <span className="label">Trabajos cobrados</span>
          <div className="amount-num" style={{ marginTop: 4 }}>{releasedCount} pagados</div>
        </div>
      </div>

      {/* LISTA DE PEDIDOS ASIGNADOS AL FREELANCER */}
      <h2>Pedidos Asignados (Entra para entregar y solicitar revisión del Bot IA)</h2>
      {pacts.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>No hay pedidos asignados en este momento.</p>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {pacts.map((p) => {
            const st = humanStatus(p.status);
            const isPaid = p.status.toLowerCase() === "released";
            return (
              <div className="card" key={p.id} style={{ margin: 0, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                <div style={{ maxWidth: 620 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 16 }}>{p.title ?? p.id}</strong>
                    <span className={`badge ${st.cls}`}>{st.label}</span>
                  </div>
                  <div className="label" style={{ marginTop: 4 }}>
                    Código: <code>{p.id}</code> · Pago garantizado: <strong>{p.amount}</strong>
                  </div>
                  {Array.isArray(p.criteria_json?.checklist) && p.criteria_json!.checklist.length > 0 ? (
                    <div className="label" style={{ marginTop: 4 }}>
                      Requisitos: {p.criteria_json!.checklist.join(" · ")}
                    </div>
                  ) : null}
                </div>
                <a href={`/pact/${encodeURIComponent(p.id)}`} className={isPaid ? "btn btn-secondary" : "btn btn-primary"}>
                  {isPaid ? (
                    <>
                      <IconCheckCircle size={15} /> Ver recibo de pago
                    </>
                  ) : (
                    <>
                      <IconShieldCheck size={15} /> Entrar al pedido y entregar
                    </>
                  )}
                </a>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
