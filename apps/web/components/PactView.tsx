"use client";

import { useEffect, useState } from "react";

type Evidence = {
  id?: string;
  source_url?: string;
  snapshot_sha256?: string;
  verdict?: string;
  confidence?: number | string;
  rationale?: string;
  injected?: boolean;
  created_at?: string;
};

type PactResponse = {
  pact: {
    id: string;
    pda: string;
    status: string;
    audit_verdict: string | null;
    amount: string;
    deadline: string;
    criteria_hash?: string;
    evidence_hash?: string | null;
    signature?: string | null;
    source_url?: string | null;
    criteria?: string;
  };
  evidence: Evidence[];
  snapshotUrl: string | null;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export default function PactView({ id }: { id: string }) {
  const [data, setData] = useState<PactResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${apiUrl}/pacts/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`La API devolvió ${response.status}`);
        return (await response.json()) as PactResponse;
      })
      .then(setData)
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "No se pudo consultar el pacto");
      });
    return () => controller.abort();
  }, [id]);

  if (error) return <p className="error">No se pudo cargar el pacto: {error}</p>;
  if (!data) return <p className="loading">Consultando el estado de {id}…</p>;

  const { pact, evidence, snapshotUrl } = data;
  const latest = evidence[0];

  return (
    <section>
      <h1>Pacto <code>{pact.id}</code></h1>
      <p>
        Estado en cadena: <span className="badge">{pact.status}</span>{" "}
        {pact.audit_verdict ? <>· Veredicto: <span className="badge">{pact.audit_verdict}</span></> : null}
      </p>

      <div className="card">
        <div className="row"><span className="label">PDA</span><span className="value">{pact.pda}</span></div>
        <div className="row"><span className="label">Monto</span><span className="value">{pact.amount}</span></div>
        <div className="row"><span className="label">Deadline</span><span className="value">{pact.deadline}</span></div>
        <div className="row"><span className="label">Hash de criterios</span><span className="value">{pact.criteria_hash ?? "—"}</span></div>
        <div className="row"><span className="label">Hash de evidencia</span><span className="value">{pact.evidence_hash ?? "—"}</span></div>
        <div className="row"><span className="label">Transacción</span><span className="value">{pact.signature ?? "—"}</span></div>
      </div>

      <h2>Evidencia anclada</h2>
      {latest ? (
        <div className="card">
          <div className="row"><span className="label">Fuente</span><span className="value">{latest.source_url ?? "—"}</span></div>
          <div className="row"><span className="label">SHA-256</span><span className="value">{latest.snapshot_sha256 ?? "—"}</span></div>
          <div className="row"><span className="label">Veredicto</span><span className="value">{latest.verdict ?? "—"}</span></div>
          <div className="row"><span className="label">Confianza</span><span className="value">{String(latest.confidence ?? "—")}</span></div>
          {latest.injected ? <p className="error">Prompt injection detectado: evidencia descartada.</p> : null}
          {latest.rationale ? <pre>{latest.rationale}</pre> : null}
          {snapshotUrl ? <p><a href={snapshotUrl} target="_blank" rel="noreferrer">Ver snapshot almacenado →</a></p> : null}
        </div>
      ) : (
        <p className="loading">Todavía no hay evidencia registrada para este pacto.</p>
      )}
    </section>
  );
}
