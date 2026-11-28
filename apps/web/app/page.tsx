export default function Home() {
  return (
    <section>
      <h1>Acuerdos que se cumplen solos.</h1>
      <p>
        Chaski convierte un acuerdo en lenguaje natural en un pacto programable: la evidencia se
        captura con Firecrawl, se ancla con SHA-256 y un agente verifica el resultado antes de
        liberar el pago desde una PDA en Solana Devnet.
      </p>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Cómo funciona</h2>
        <ol className="criteria">
          <li><strong>Dictar:</strong> el creador describe el entregable por voz; ElevenLabs lo transcribe al español.</li>
          <li><strong>Depositar:</strong> los fondos quedan en el vault ATA de la PDA del pacto.</li>
          <li><strong>Verificar:</strong> Firecrawl toma un snapshot aislado del sitio entregado y calcula su hash.</li>
          <li><strong>Resolver:</strong> el verifier firma en cadena: aprobado libera, rechazo retiene, deadline reembolsa.</li>
        </ol>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Explorar</h2>
        <p>
          <a href="/pact/demo-pacto">Ver el pacto demo →</a>
          <br />
          <a href="/demo-target">Ver la página de evidencia que audita Firecrawl →</a>
        </p>
      </div>
    </section>
  );
}
