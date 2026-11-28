import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chaski · Acuerdos programables",
  description: "Auditoría verificable y custodia programable sobre Solana Devnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <header>
          <div className="brand">Chaski<span>.</span></div>
          <nav className="nav">
            <a href="/">Inicio</a>
            <a href="/demo-target">Evidencia</a>
            <a href="/pact/demo-pacto">Pacto demo</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer>
          Chaski · Escrow agéntico en Solana Devnet · Evidencia anclada por SHA-256 en la PDA.
        </footer>
      </body>
    </html>
  );
}
