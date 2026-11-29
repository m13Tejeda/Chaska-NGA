"use client";

import { useEffect, useState } from "react";
import { getStoredAuth, subscribeAuthChange, type AuthSession } from "@/lib/auth";

export default function RequireAuth({
  children,
}: {
  children: (session: AuthSession) => React.ReactNode;
}) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const checkAndRedirect = () => {
      const current = getStoredAuth();
      if (!current) {
        const next = `${window.location.pathname}${window.location.search}`;
        const target = next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";
        window.location.replace(target);
        return;
      }
      setSession(current);
      setChecked(true);
    };

    checkAndRedirect();
    return subscribeAuthChange(checkAndRedirect);
  }, []);

  if (!checked || !session) {
    return <p className="loading">Verificando sesión…</p>;
  }

  return <>{children(session)}</>;
}
