"use client";

import { FormEvent, useMemo, useState } from "react";
import { hasSupabasePublicConfig, signInWithPassword, signUpWithKyc } from "@/lib/auth";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signup, setSignup] = useState(initialSignup);
  const configured = useMemo(() => hasSupabasePublicConfig(), []);

  function set<K extends keyof typeof initialSignup>(key: K, value: (typeof initialSignup)[K]) {
    setSignup((s) => ({ ...s, [key]: value }));
  }

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setError(null); setSuccess(null);
    if (!configured) return setError("Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.");
    setBusy(true);
    try {
      const session = await signInWithPassword(loginEmail.trim(), loginPassword);
      localStorage.setItem("chaski_auth", JSON.stringify({ access_token: session.access_token, user: session.user }));
      setSuccess("Sesión iniciada correctamente. Puedes volver al simulador.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar sesión.");
    } finally { setBusy(false); }
  }

  async function onSignup(e: FormEvent) {
    e.preventDefault();
    setError(null); setSuccess(null);
    if (!configured) return setError("Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.");
    if (signup.password.length < 10) return setError("La contraseña debe tener al menos 10 caracteres.");
    if (signup.password !== signup.confirmPassword) return setError("Las contraseñas no coinciden.");
    if (!isAdult(signup.dateOfBirth)) return setError("Debes ser mayor de 18 años para crear una cuenta.");
    if (!/^\+[1-9]\d{7,14}$/.test(signup.phoneE164.trim())) return setError("Teléfono inválido. Usa formato E.164, ej. +51987654321.");
    if (!signup.termsAccepted || !signup.privacyAccepted) return setError("Debes aceptar términos y política de privacidad.");
    if (!signup.captchaChecked) return setError("Completa la verificación anti-bot para continuar.");
    if (signup.pepDeclared && !signup.pepDetails.trim()) return setError("Si declaras PEP, indica el cargo/relación.");
    setBusy(true);
    try {
      const result = await signUpWithKyc({
        ...signup,
        captchaProvider: "self-declared-ui-check",
        captchaToken: "ui-checkbox-checked", // Reemplazar por token real (Turnstile/hCaptcha/reCAPTCHA) en producción
      });
      if (result.session?.access_token) {
        localStorage.setItem("chaski_auth", JSON.stringify({ access_token: result.session.access_token, user: result.session.user }));
        setSuccess("Cuenta creada e iniciada. Tu perfil quedó en estado KYC pendiente de verificación.");
      } else {
        setSuccess("Cuenta creada. Revisa tu correo para verificar el email antes de iniciar sesión. KYC pendiente de revisión.");
      }
      setSignup(initialSignup);
      setMode("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la cuenta.");
    } finally { setBusy(false); }
  }

  return (
    <section>
      <h1>Acceso seguro a Chaski</h1>
      <p style={{ maxWidth: 760 }}>
        Inicia sesión o crea una cuenta con verificación mínima tipo bancaria. Los datos se registran para validar identidad real
        y prevenir fraude/bots; la aprobación final de KYC queda en revisión.
      </p>

      <div className="card" style={{ maxWidth: 920 }}>
        <div className="role-tabs" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
          <button type="button" className={`role-tab ${mode === "login" ? "active" : ""}`} onClick={() => setMode("login")}>
            <span className="role-tab-head">Iniciar sesión</span>
            <span className="role-tab-desc">Accede con tu correo y contraseña</span>
          </button>
          <button type="button" className={`role-tab ${mode === "signup" ? "active" : ""}`} onClick={() => setMode("signup")}>
            <span className="role-tab-head">Crear cuenta</span>
            <span className="role-tab-desc">Registro con datos mínimos y verificación</span>
          </button>
        </div>

        {!configured ? (
          <div className="banner-warn">
            <strong>Configuración requerida:</strong> define <code>NEXT_PUBLIC_SUPABASE_URL</code> y <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>.
            El SQL con tablas de perfil/KYC está en <code>supabase/migrations/001_initial_schema.sql</code>.
          </div>
        ) : null}

        {mode === "login" ? (
          <form onSubmit={onLogin} className="card-subtle">
            <div style={{ marginBottom: 12 }}>
              <label className="field-label" htmlFor="login-email">Correo electrónico</label>
              <input id="login-email" className="input-field" type="email" autoComplete="email" required value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label className="field-label" htmlFor="login-password">Contraseña</label>
              <input id="login-password" className="input-field" type="password" autoComplete="current-password" required value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} />
            </div>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Ingresando..." : "Iniciar sesión"}</button>
          </form>
        ) : (
          <form onSubmit={onSignup} className="card-subtle">
            <h3 style={{ fontSize: 16 }}>Datos de cuenta</h3>
            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div><label className="field-label">Correo</label><input className="input-field" type="email" required value={signup.email} onChange={(e)=>set("email",e.target.value)} /></div>
              <div><label className="field-label">Teléfono (E.164)</label><input className="input-field" placeholder="+51987654321" required value={signup.phoneE164} onChange={(e)=>set("phoneE164",e.target.value)} /></div>
              <div><label className="field-label">Contraseña (mín. 10)</label><input className="input-field" type="password" minLength={10} required value={signup.password} onChange={(e)=>set("password",e.target.value)} /></div>
              <div><label className="field-label">Confirmar contraseña</label><input className="input-field" type="password" minLength={10} required value={signup.confirmPassword} onChange={(e)=>set("confirmPassword",e.target.value)} /></div>
            </div>

            <h3 style={{ fontSize: 16, marginTop: 18 }}>Identidad (KYC mínimo)</h3>
            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={{ gridColumn: "1 / -1" }}><label className="field-label">Nombre completo legal</label><input className="input-field" required value={signup.fullName} onChange={(e)=>set("fullName",e.target.value)} /></div>
              <div><label className="field-label">Fecha de nacimiento</label><input className="input-field" type="date" required value={signup.dateOfBirth} onChange={(e)=>set("dateOfBirth",e.target.value)} /></div>
              <div><label className="field-label">Nacionalidad (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.nationality} onChange={(e)=>set("nationality",e.target.value.toUpperCase())} /></div>
              <div><label className="field-label">Tipo de documento</label>
                <select className="input-field" value={signup.documentType} onChange={(e)=>set("documentType",e.target.value)}>
                  <option value="dni">DNI</option><option value="passport">Pasaporte</option><option value="ce">Carné de extranjería</option><option value="ruc_personal">RUC personal</option><option value="other">Otro</option>
                </select>
              </div>
              <div><label className="field-label">N° documento</label><input className="input-field" required value={signup.documentNumber} onChange={(e)=>set("documentNumber",e.target.value)} /></div>
              <div><label className="field-label">País emisor doc. (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.documentCountry} onChange={(e)=>set("documentCountry",e.target.value.toUpperCase())} /></div>
              <div><label className="field-label">Ocupación</label><input className="input-field" required value={signup.occupation} onChange={(e)=>set("occupation",e.target.value)} /></div>
              <div><label className="field-label">Origen de fondos</label>
                <select className="input-field" value={signup.sourceOfFunds} onChange={(e)=>set("sourceOfFunds",e.target.value)}>
                  <option value="salary">Salario</option><option value="business">Negocio propio</option><option value="savings">Ahorros</option><option value="investments">Inversiones</option><option value="remittance">Remesas</option><option value="other">Otro</option>
                </select>
              </div>
            </div>

            <h3 style={{ fontSize: 16, marginTop: 18 }}>Domicilio</h3>
            <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={{ gridColumn: "1 / -1" }}><label className="field-label">Dirección</label><input className="input-field" required value={signup.addressLine1} onChange={(e)=>set("addressLine1",e.target.value)} /></div>
              <div><label className="field-label">Ciudad</label><input className="input-field" required value={signup.addressCity} onChange={(e)=>set("addressCity",e.target.value)} /></div>
              <div><label className="field-label">Estado/Región</label><input className="input-field" value={signup.addressState} onChange={(e)=>set("addressState",e.target.value)} /></div>
              <div><label className="field-label">Código postal</label><input className="input-field" value={signup.addressPostalCode} onChange={(e)=>set("addressPostalCode",e.target.value)} /></div>
              <div><label className="field-label">País residencia (ISO-2)</label><input className="input-field" maxLength={2} required value={signup.addressCountry} onChange={(e)=>set("addressCountry",e.target.value.toUpperCase())} /></div>
            </div>

            <div className="card" style={{ marginTop: 16 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14 }}>
                <input type="checkbox" checked={signup.pepDeclared} onChange={(e)=>set("pepDeclared",e.target.checked)} />
                <span>Soy Persona Expuesta Políticamente (PEP) o tengo relación cercana con una.</span>
              </label>
              {signup.pepDeclared ? (
                <div style={{ marginTop: 10 }}>
                  <label className="field-label">Detalle PEP (cargo/relación)</label>
                  <input className="input-field" required value={signup.pepDetails} onChange={(e)=>set("pepDetails",e.target.value)} />
                </div>
              ) : null}
            </div>

            <div className="card" style={{ marginTop: 12 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14, marginBottom: 8 }}>
                <input type="checkbox" checked={signup.captchaChecked} onChange={(e)=>set("captchaChecked",e.target.checked)} />
                <span>Verificación anti-bot: confirmo que soy una persona real (reemplazar por Turnstile/hCaptcha/reCAPTCHA en producción).</span>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14, marginBottom: 8 }}>
                <input type="checkbox" checked={signup.termsAccepted} onChange={(e)=>set("termsAccepted",e.target.checked)} />
                <span>Acepto los Términos y Condiciones del servicio.</span>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14 }}>
                <input type="checkbox" checked={signup.privacyAccepted} onChange={(e)=>set("privacyAccepted",e.target.checked)} />
                <span>Acepto la Política de Privacidad y el tratamiento de datos para KYC/prevención de fraude.</span>
              </label>
            </div>

            <div style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Creando cuenta..." : "Crear cuenta segura"}</button>
              <span className="label" style={{ alignSelf: "center" }}>La cuenta queda sujeta a verificación de email y revisión KYC.</span>
            </div>
          </form>
        )}

        {error ? <div className="banner-danger" style={{ marginTop: 14 }}>{error}</div> : null}
        {success ? <div className="banner-ok" style={{ marginTop: 14 }}>{success}</div> : null}
      </div>
    </section>
  );
}
