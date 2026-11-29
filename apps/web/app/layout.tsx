import type { Metadata } from "next";
import TopNav from "@/components/TopNav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chaski · Pagos Protegidos con Árbitro IA",
  description: "Plataforma de acuerdos y pagos protegidos para Empresas Contratantes y Freelancers con verificación automática.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <TopNav />
        <main>{children}</main>
        <footer>
          <strong>Chaski (PactoVoice)</strong> — Plataforma de custodia programable en USDC sobre Solana para Empresas y Freelancers.
        </footer>
      </body>
    </html>
  );
}
