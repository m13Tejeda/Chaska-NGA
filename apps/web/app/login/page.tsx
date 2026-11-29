"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { IconArrowRight, IconCheckCircle } from "@/components/Icons";
import {
  fetchMyProfile,
  getStoredAuth,
  hasSupabasePublicConfig,
  loginAsDemoRole,
  saveStoredAuth,
  signInWithPassword,
  signOut,
  signUpWithKyc,
  type AccountRole,
  type AuthSession,
} from "@/lib/auth";

type Mode = "login" | "signup";

const initialSignup = {
  email: "",
  password: "",
  confirmPassword: "",
  fullName: "",
  dateOfBirth: "",
  nationality: "PE",
  documentType: "dni",
  documentNumber: "",
  documentCountry: "PE",
  phoneE164: "",
  addressLine1: "",
  addressCity: "",
  addressState: "",
  addressPostalCode: "",
  addressCountry: "PE",
  occupation: "",
  sourceOfFunds: "salary",
  pepDeclared: false,
  pepDetails: "",
  termsAccepted: false,
  privacyAccepted: false,
  captchaChecked: false,
};

function isAdult(dateOfBirth: string) {
  if (!dateOfBirth) return false;
  const dob = new Date(dateOfBirth + "T00:00:00Z");
  if (Number.isNaN(dob.getTime())) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age >= 18;
}

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [accountRole, setAccountRole] = useState<AccountRole>("company");
  const [nextPath, setNextPath] = useState("/");
  const [session, setSession] = useState<AuthSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signup, setSignup] = useState(initialSignup);
  const configured = useMemo(() => hasSupabasePublicConfig(), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qRole = params.get("role");
    const qMode = params.get("mode");
    const qNext = params.get("next");
    if (qRole === "freelancer" || qRole === "company") setAccountRole(qRole);
    if (qMode === "signup") setMode("signup");
    if (qNext && qNext.startsWith("/")) setNextPath(qNext);

    const existing = getStoredAuth();
    if (!existing) return;
    setSession(existing);
    if (!existing.is_demo && !existing.profile && existing.access_token) {
      void fetchMyProfile(existing.access_token).then((me) => {
        if (me.profile || me.accountRole) {
          const updated: AuthSession = {
            ...existing,
            profile: me.profile ?? existing.profile,
            account_role: me.accountRole ?? existing.account_role,
          };
          saveStoredAuth(updated);
          setSession(updated);
        }
      });
    }
  }, []);

  function set<K extends keyof typeof initialSignup>(key: K, value: (typeof initialSignup)[K]) {
    setSignup((s) => ({ ...s, [key]: value }));
  }

  function redirectAfterLogin() {
    window.location.replace(nextPath || "/");
  }

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!configured) return setError("Falta configuración de Supabase en .env.local.");
    setBusy(true);
    try {
      const next = await signInWithPassword(loginEmail.trim(), loginPassword);
      setSession(next);
      redirectAfterLogin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Correo o contraseña incorrectos.");
    } finally {
      setBusy(false);
    }
  }

  async function onSignup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!configured) return setError("Falta configuración de Supabase en .env.local.");
    if (signup.password.length < 10) return setError("La contraseña debe tener al menos 10 caracteres.");
    if (signup.password !== signup.confirmPassword) return setError("Las contraseñas no coinciden.");
    if (!isAdult(signup.dateOfBirth)) return setError("Debes ser mayor de 18 años para crear una cuenta.");
    if (!/^\+[1-9]\d{7,14}$/.test(signup.phoneE164.trim())) {
      return setError("Teléfono inválido. Usa formato internacional E.164, ej. +51987654321.");
    }
    if (!signup.termsAccepted || !signup.privacyAccepted) return setError("Debes aceptar términos y política de privacidad.");
    if (!signup.captchaChecked) return setError("Confirma la verificación anti-bot para continuar.");
    if (signup.pepDeclared && !signup.pepDetails.trim()) return setError("Si declaras PEP, indica el cargo o relación.");

    setBusy(true);
    try {
      const result = await signUpWithKyc({
        ...signup,
        accountRole,
        captchaProvider: "self-declared-ui-check",
        captchaToken: "ui-checkbox-checked",
      });
      if (result.session) {
        setSession(result.session);
        redirectAfterLogin();
        return;
      }
      setSuccess(
        `Cuenta de ${accountRole === "freelancer" ? "Freelancer" : "Empresa"} registrada. Revisa tu correo para confirmar antes de entrar.`,
      );
      setSignup(initialSignup);
      setMode("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la cuenta.");
    } finally {
      setBusy(false);
    }
  }

  async function onLogout() {
    setBusy(true);
    try {
      await signOut();
      setSession(null);
      setSuccess("Sesión cerrada.");
    } finally {
      setBusy(false);
    }
  }

  if (session) {
    const p = session.profile;
    const isFreelancer = session.account_role === "freelancer";
    return (
      <section style={{ maxWidth: 560, margin: "24px auto" }}>
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--accent-hover)", fontWeight: 700, marginBottom: 12 }}>
            <IconCheckCircle size={18} />
            {p?.full_name ?? session.user.email}
          </div>

          <div className="row">
            <span className="label">Tipo de cuenta</span>
            <span className="badge">{isFreelancer ? "Freelancer" : "Empresa Contratante"}</span>
          </div>
          <div className="row">
            <span className="label">Correo</span>
            <span className="value">{p?.email ?? session.user.email}</span>
          </div>
          {p ? (
            <div className="row">
              <span className="label">Estado KYC</span>
              <span className={`badge ${p.kyc_status === "approved" ? "" : "warn"}`}>
                {p.kyc_status === "approved" ? "Verificado" : p.kyc_status}
              </span>
            </div>
          ) : null}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
            <a href="/" className="btn btn-primary" style={{ flex: 1 }}>
              Ir a mi Panel <IconArrowRight size={15} />
            </a>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                loginAsDemoRole(isFreelancer ? "company" : "freelancer");
                window.location.replace("/");
              }}
            >
              Cambiar a {isFreelancer ? "Empresa" : "Freelancer"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void onLogout()}>
              Salir
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section style={{ maxWidth: mode === "login" ? 440 : 680, margin: "28px auto" }}>
      <div className="card" style={{ padding: 24 }}>
        <div style={{ marginBottom: 16 }}>
          <h1 style={{ fontSize: 22, marginBottom: 4 }}>
            {mode === "login" ? "Iniciar sesión" : "Crear cuenta"}
          </h1>
          <p style={{ fontSize: 13.5, margin: 0 }}>
            {mode === "login"
              ? "Ingresa con tu cuenta para acceder a tus acuerdos."
              : "Completa tu registro para operar como Empresa o Freelancer."}
          </p>
        </div>

        {/* Selector discreto tipo segmented control */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 4,
            background: "var(--surface-subtle)",
            padding: 4,
            borderRadius: 10,
            border: "1px solid var(--border)",
            marginBottom: 18,
          }}
        >
          <button
            type="button"
            onClick={() => { setMode("login"); setError(null); }}
            style={{
              padding: "7px 10px",
              borderRadius: 7,
              border: 0,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              background: mode === "login" ? "var(--surface)" : "transparent",
              color: mode === "login" ? "var(--ink)" : "var(--ink-muted)",
              boxShadow: mode === "login" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
            }}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            onClick={() => { setMode("signup"); setError(null); }}
            style={{
              padding: "7px 10px",
              borderRadius: 7,
              border: 0,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              background: mode === "signup" ? "var(--surface)" : "transparent",
              color: mode === "signup" ? "var(--ink)" : "var(--ink-muted)",
              boxShadow: mode === "signup" ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
            }}
          >
            Crear cuenta
          </button>
        </div>

        {mode === "login" ? (
          <form onSubmit={onLogin}>
            <div style={{ marginBottom: 12 }}>
              <label className="field-label" htmlFor="login-email">Correo electrónico</label>
              <input
                id="login-email"
                className="input-field"
                type="email"
                autoComplete="email"
                placeholder="tu@correo.com"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label className="field-label" htmlFor="login-password">Contraseña</label>
              <input
                id="login-password"
                className="input-field"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••••"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
              {busy ? "Verificando..." : "Entrar"}
            </button>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)", textAlign: "center", fontSize: 12.5, color: "var(--ink-muted)" }}>
              Acceso rápido de evaluación:{" "}
              <button
                type="button"
                onClick={() => { loginAsDemoRole("company"); redirectAfterLogin(); }}
                style={{ background: "none", border: 0, color: "var(--accent)", fontWeight: 600, cursor: "pointer", padding: "0 4px" }}
              >
                Empresa (Carlos)
              </button>
              ·
              <button
                type="button"
                onClick={() => { loginAsDemoRole("freelancer"); redirectAfterLogin(); }}
                style={{ background: "none", border: 0, color: "var(--accent)", fontWeight: 600, cursor: "pointer", padding: "0 4px" }}
              >
                Freelancer (Lucía)
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={onSignup}>
            <div style={{ marginBottom: 14 }}>
              <label className="field-label">Tipo de cuenta</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setAccountRole("company")}
                  className={`btn ${accountRole === "company" ? "btn-primary" : "btn-secondary"}`}
                  style={{ fontSize: 13, padding: "8px 10px" }}
                >
                  Empresa Contratante
                </button>
                <button
                  type="button"
                  onClick={() => setAccountRole("freelancer")}
                  className={`btn ${accountRole === "freelancer" ? "btn-primary" : "btn-secondary"}`}
                  style={{ fontSize: 13, padding: "8px 10px" }}
                >
                  Freelancer
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label className="field-label">Correo</label><input className="input-field" type="email" required value={signup.email} onChange={(e) => set("email", e.target.value)} /></div>
              <div><label className="field-label">Teléfono (E.164)</label><input className="input-field" placeholder="+51987654321" required value={signup.phoneE164} onChange={(e) => set("phoneE164", e.target.value)} /></div>
              <div><label className="field-label">Contraseña (mín. 10)</label><input className="input-field" type="password" minLength={10} required value={signup.password} onChange={(e) => set("password", e.target.value)} /></div>
              <div><label className="field-label">Confirmar contraseña</label><input className="input-field" type="password" minLength={10} required value={signup.confirmPassword} onChange={(e) => set("confirmPassword", e.target.value)} /></div>
              <div style={{ gridColumn: "1 / -1" }}><label className="field-label">Nombre completo legal</label><input className="input-field" required value={signup.fullName} onChange={(e) => set("fullName", e.target.value)} /></div>
              <div><label className="field-label">Fecha de nacimiento</label><input className="input-field" type="date" required value={signup.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} /></div>
              <div><label className="field-label">Nacionalidad (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.nationality} onChange={(e) => set("nationality", e.target.value.toUpperCase())} /></div>
              <div>
                <label className="field-label">Documento</label>
                <select className="input-field" value={signup.documentType} onChange={(e) => set("documentType", e.target.value)}>
                  <option value="dni">DNI</option>
                  <option value="passport">Pasaporte</option>
                  <option value="ce">Carné de extranjería</option>
                  <option value="ruc_personal">RUC personal</option>
                  <option value="other">Otro</option>
                </select>
              </div>
              <div><label className="field-label">N° documento</label><input className="input-field" required value={signup.documentNumber} onChange={(e) => set("documentNumber", e.target.value)} /></div>
              <div><label className="field-label">País doc. (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.documentCountry} onChange={(e) => set("documentCountry", e.target.value.toUpperCase())} /></div>
              <div><label className="field-label">Ocupación</label><input className="input-field" required value={signup.occupation} onChange={(e) => set("occupation", e.target.value)} /></div>
              <div>
                <label className="field-label">Origen de fondos</label>
                <select className="input-field" value={signup.sourceOfFunds} onChange={(e) => set("sourceOfFunds", e.target.value)}>
                  <option value="salary">Salario</option>
                  <option value="business">Negocio propio</option>
                  <option value="savings">Ahorros</option>
                  <option value="investments">Inversiones</option>
                  <option value="remittance">Remesas</option>
                  <option value="other">Otro</option>
                </select>
              </div>
              <div><label className="field-label">País residencia (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.addressCountry} onChange={(e) => set("addressCountry", e.target.value.toUpperCase())} /></div>
              <div style={{ gridColumn: "1 / -1" }}><label className="field-label">Dirección</label><input className="input-field" required value={signup.addressLine1} onChange={(e) => set("addressLine1", e.target.value)} /></div>
              <div><label className="field-label">Ciudad</label><input className="input-field" required value={signup.addressCity} onChange={(e) => set("addressCity", e.target.value)} /></div>
              <div><label className="field-label">Estado / Región</label><input className="input-field" value={signup.addressState} onChange={(e) => set("addressState", e.target.value)} /></div>
            </div>

            <div style={{ marginTop: 12, display: "grid", gap: 6, fontSize: 13 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={signup.pepDeclared} onChange={(e) => set("pepDeclared", e.target.checked)} />
                <span>Soy Persona Expuesta Políticamente (PEP)</span>
              </label>
              {signup.pepDeclared ? (
                <input className="input-field" placeholder="Indica cargo o relación PEP" required value={signup.pepDetails} onChange={(e) => set("pepDetails", e.target.value)} />
              ) : null}
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={signup.captchaChecked} onChange={(e) => set("captchaChecked", e.target.checked)} />
                <span>Confirmo que soy una persona real (anti-bot)</span>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={signup.termsAccepted} onChange={(e) => set("termsAccepted", e.target.checked)} />
                <span>Acepto los Términos y Condiciones</span>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={signup.privacyAccepted} onChange={(e) => set("privacyAccepted", e.target.checked)} />
                <span>Acepto la Política de Privacidad (KYC)</span>
              </label>
            </div>

            <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%", marginTop: 14 }}>
              {busy ? "Creando cuenta..." : "Crear cuenta"}
            </button>
          </form>
        )}

        {error ? <div className="banner-danger" style={{ marginTop: 12, padding: "10px 12px", fontSize: 13 }}>{error}</div> : null}
        {success ? <div className="banner-ok" style={{ marginTop: 12, padding: "10px 12px", fontSize: 13 }}>{success}</div> : null}
      </div>
    </section>
  );
}
