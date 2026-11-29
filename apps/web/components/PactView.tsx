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

type OnchainResponse = {
  pda?: string;
  status?: string;
  evidenceHash?: string | null;
  criteriaHash?: string | null;
  amount?: string | number;
  mint?: string | null;
  vault?: string | null;
  signature?: string | null;
  hashValid?: boolean | null;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export default function PactView({ id }: { id: string }) {
  const [data, setData] = useState<PactResponse | null>(null);
  const [onchain, setOnchain] = useState<OnchainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onchainError, setOnchainError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const encodedId = encodeURIComponent(id);

    fetch(`${apiUrl}/pacts/${encodedId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`La API devolvió ${response.status}`);
        return (await response.json()) as PactResponse;
      })
      .then(setData)
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "No se pudo consultar el pacto");
      });

    // Estado en cadena: si falla, la vista sigue funcionando con los datos off-chain.
    fetch(`${apiUrl}/api/pacts/${encodedId}/onchain`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`La API devolvió ${response.status}`);
        return (await response.json()) as OnchainResponse;
      })
      .then(setOnchain)
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setOnchainError(err instanceof Error ? err.message : "No se pudo consultar la cadena");
      });

    return () => controller.abort();
  }, [id]);

  if (error) return <p className="error">No se pudo cargar el pacto: {error}</p>;
  if (!data) return <p className="loading">Consultando el estado de {id}…</p>;

  const { pact, evidence, snapshotUrl } = data;
  const latest = evidence[0];
  const hashVerified = onchain?.hashValid === true;

  return (
    <section>
      <h1>Pacto <code>{pact.id}</code></h1>
      <p>
        Estado ON-CHAIN:{" "}
        {onchain?.status ? (
          <span className="badge">ON-CHAIN · {onchain.status}</span>
        ) : (
          <span className="badge warn">ON-CHAIN NO DISPONIBLE</span>
        )}
        {pact.audit_verdict ? (
          <> · Veredicto OFF-CHAIN: <span className="badge">{pact.audit_verdict}</span></>
        ) : null}
      </p>

      {onchainError ? (
        <div className="card" data-chaski="degraded">
          <p className="error" style={{ margin: 0 }}>
            Estado degradado: no se pudo consultar el estado on-chain ({onchainError}).
            Se muestra únicamente la información registrada fuera de cadena.
          </p>
        </div>
      ) : null}

      <p>
        Integridad SHA-256:{" "}
        <span className={`badge ${hashVerified ? "" : "warn"}`}>
          {hashVerified ? "SHA-256 verificado" : "NO verificado"}
        </span>
      </p>

      <div className="card">
        <div className="row"><span className="label">PDA</span><span className="value">{onchain?.pda ?? pact.pda}</span></div>
        <div className="row"><span className="label">Monto</span><span className="value">{String(onchain?.amount ?? pact.amount)}</span></div>
        <div className="row"><span className="label">Mint</span><span className="value">{onchain?.mint ?? "—"}</span></div>
        <div className="row"><span className="label">Vault</span><span className="value">{onchain?.vault ?? "—"}</span></div>
        <div className="row"><span className="label">Deadline</span><span className="value">{pact.deadline}</span></div>
        <div className="row"><span className="label">Hash de criterios (ON-CHAIN)</span><span className="value">{onchain?.criteriaHash ?? pact.criteria_hash ?? "—"}</span></div>
        <div className="row"><span className="label">Hash de evidencia (ON-CHAIN)</span><span className="value">{onchain?.evidenceHash ?? pact.evidence_hash ?? "—"}</span></div>
        <div className="row"><span className="label">Transacción</span><span className="value">{onchain?.signature ?? pact.signature ?? "—"}</span></div>
        {!onchain ? <div className="row"><span className="label">Estado en BD (no verificado en cadena)</span><span className="value">{pact.status}</span></div> : null}
      </div>

      <h2>Evidencia y veredicto OFF-CHAIN</h2>
      {latest ? (
        <div className="card">
          <div className="row"><span className="label">Fuente</span><span className="value">{latest.source_url ?? "—"}</span></div>
          <div className="row"><span className="label">Hash del snapshot (SHA-256)</span><span className="value">{latest.snapshot_sha256 ?? "—"}</span></div>
          <div className="row"><span className="label">Veredicto OFF-CHAIN</span><span className="value">{latest.verdict ?? "—"}</span></div>
          <div className="row"><span className="label">Confianza</span><span className="value">{String(latest.confidence ?? "—")}</span></div>
          {latest.injected ? <p className="error">Prompt injection detectado: evidencia descartada.</p> : null}
          {latest.rationale ? <pre>{latest.rationale}</pre> : null}
          {snapshotUrl ? <p><a href={snapshotUrl} target="_blank" rel="noreferrer">Ver snapshot almacenado →</a></p> : null}
        </div>
      ) : (
        <div className="card">
          <p className="loading" style={{ margin: 0 }}>Todavía no hay evidencia registrada para este pacto.</p>
          {snapshotUrl ? <p><a href={snapshotUrl} target="_blank" rel="noreferrer">Ver snapshot almacenado →</a></p> : null}
        </div>
      )}
    </section>
  );
}
