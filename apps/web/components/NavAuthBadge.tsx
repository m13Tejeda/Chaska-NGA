"use client";

import { useEffect, useState } from "react";
import { IconBriefcase, IconUser } from "@/components/Icons";
import { getStoredAuth, subscribeAuthChange, type AuthSession } from "@/lib/auth";

export default function NavAuthBadge() {
  const [session, setSession] = useState<AuthSession | null>(null);

  useEffect(() => {
    const sync = () => setSession(getStoredAuth());
    sync();
    return subscribeAuthChange(sync);
  }, []);

  if (!session) {
    return (
      <a href="/login" className="btn btn-primary" style={{ padding: "7px 13px", fontSize: 13 }}>
        <IconUser size={14} />
        Iniciar sesión / Crear cuenta
      </a>
    );
  }

  const isFreelancer = session.account_role === "freelancer";
  const roleLabel = isFreelancer ? "Freelancer" : "Empresa";
  const name = session.profile?.full_name || session.user.email || "Mi cuenta";
  const shortName = name.split(" ").slice(0, 2).join(" ");

  return (
    <a href="/login" className="nav-link" style={{ background: "var(--accent-soft)", color: "var(--accent-hover)" }}>
      {isFreelancer ? <IconBriefcase size={15} /> : <IconUser size={15} />}
      {roleLabel} · {shortName}
    </a>
  );
}
