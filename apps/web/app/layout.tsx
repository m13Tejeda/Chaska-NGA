import type { Metadata } from "next";
import { IconGlobe, IconReceipt, IconShieldCheck, IconUser } from "@/components/Icons";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chaski · Pagos Protegidos con Árbitro IA",
  description: "Bóveda segura para contratar y cobrar servicios digitales con verificación automática en Solana.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <a href="/" className="brand">
              <span className="brand-mark">
                <IconShieldCheck size={16} />
              </span>
              Chaski
              <span className="brand-sub">Pagos protegidos con Árbitro IA</span>
            </a>
            <nav className="nav" aria-label="Navegación principal">
              <a href="/" className="nav-link">
                <IconUser size={15} />
                Simulador por roles
              </a>
              <a href="/demo-target" className="nav-link">
                <IconGlobe size={15} />
                Web de la freelancer
              </a>
              <a href="/pact/demo-pacto" className="nav-link">
                <IconReceipt size={15} />
                Recibo oficial
              </a>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer>
          <strong>Chaski (PactoVoice)</strong> — Bóveda de custodia en USDC sobre Solana con verificación objetiva por IA y voz en español.
        </footer>
      </body>
    </html>
  );
}
