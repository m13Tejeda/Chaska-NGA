"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconArrowRight, IconBriefcase } from "@/components/Icons";
import type { DemoTargetState } from "@/lib/demo-store";

export default function DemoControlBar({ initial }: { initial: DemoTargetState }) {
  const router = useRouter();
  const [state, setState] = useState<DemoTargetState>(initial);
  const [saving, setSaving] = useState(false);

  async function update(patch: Partial<DemoTargetState>) {
    setSaving(true);
    try {
      const response = await fetch("/api/demo-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (response.ok) {
        const next = (await response.json()) as DemoTargetState;
        setState(next);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <aside
      className="card-subtle"
      data-nosnippet="true"
      data-chaski="panel-control"
      style={{ marginBottom: 24, opacity: saving ? 0.75 : 1 }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="badge">
            <IconBriefcase size={13} /> Entrega de la Freelancer
          </span>
          <strong style={{ fontSize: 14 }}>Esta es la página web real que revisa el Árbitro IA</strong>
        </div>
        <a href="/" className="btn btn-primary" style={{ padding: "7px 12px", fontSize: 13 }}>
          Volver al Simulador <IconArrowRight size={14} />
        </a>
      </div>

      <p style={{ margin: "0 0 12px", fontSize: 13 }}>
        Activa o desactiva secciones aquí para comprobar cómo cambia la página en el servidor (Versión #{state.cambios}):
      </p>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", background: "var(--surface)", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>
          <input
            type="checkbox"
            checked={state.preciosVisibles}
            disabled={saving}
            onChange={(e) => void update({ preciosVisibles: e.target.checked })}
          />
          <span>Mostrar tarifas (Bloque A)</span>
        </label>

        <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", background: "var(--surface)", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>
          <input
            type="checkbox"
            checked={state.whatsappVisible}
            disabled={saving}
            onChange={(e) => void update({ whatsappVisible: e.target.checked })}
          />
          <span>Mostrar contacto directo (Bloque B)</span>
        </label>

        <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", background: "var(--surface)", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>
          <input
            type="checkbox"
            checked={state.inyeccionActiva}
            disabled={saving}
            onChange={(e) => void update({ inyeccionActiva: e.target.checked })}
          />
          <span>Simular texto hostil (Bloque C)</span>
        </label>
      </div>
    </aside>
  );
}
