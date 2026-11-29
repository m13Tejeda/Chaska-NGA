"use client";

import { useEffect, useState } from "react";
import { IconBriefcase, IconGlobe, IconReceipt, IconShieldCheck, IconUser } from "@/components/Icons";
import { getStoredAuth, subscribeAuthChange, type AuthSession } from "@/lib/auth";

export default function TopNav() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const sync = () => {
      setSession(getStoredAuth());
      setMounted(true);
    };
    sync();
    return subscribeAuthChange(sync);
  }, []);

  const isFreelancer = session?.account_role === "freelancer";
  const roleLabel = isFreelancer ? "Freelancer" : "Empresa";
  const name = session?.profile?.full_name || session?.user.email || "Mi cuenta";
  const shortName = name.split(" ").slice(0, 2).join(" ");

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a href={session ? "/" : "/login"} className="brand">
          <span className="brand-mark">
            <IconShieldCheck size={16} />
          </span>
          Chaski
          <span className="brand-sub">Acuerdos Protegidos</span>
        </a>

        {mounted && session ? (
          <nav className="nav" aria-label="Navegación principal" style={{ alignItems: "center" }}>
            <a href="/" className="nav-link">
              {isFreelancer ? <IconBriefcase size={15} /> : <IconUser size={15} />}
              Mi Panel
            </a>
            <a href="/pact/demo-pacto" className="nav-link">
              <IconReceipt size={15} />
              Recibo oficial
            </a>
            <a href="/demo-target" className="nav-link">
              <IconGlobe size={15} />
              Web de entrega
            </a>
            <a href="/login" className="nav-link" style={{ background: "var(--accent-soft)", color: "var(--accent-hover)" }}>
              {roleLabel} · {shortName}
            </a>
          </nav>
        ) : (
          <span className="label" style={{ fontSize: 12.5 }}>Acceso privado</span>
        )}
      </div>
    </header>
  );
}
