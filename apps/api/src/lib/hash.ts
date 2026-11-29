import { createHash } from "crypto";

/** Canonical JSON: same content always yields the same bytes, independent of key order. */
export function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === "object") {
      const source = input as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(source).sort()) {
        if (source[key] !== undefined) sorted[key] = normalize(source[key]);
      }
      return sorted;
    }
    return input;
  };
  return JSON.stringify(normalize(value));
}

export function sha256Hex(bytes: string | Buffer): string {
  const hash = createHash("sha256");
  if (typeof bytes === "string") hash.update(bytes, "utf8");
  else hash.update(bytes);
  return hash.digest("hex");
}

export function hexToBytes(hex: string): number[] {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("El hash debe tener 64 caracteres hexadecimales");
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}

export function bytesToHex(bytes: number[] | Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hash estable de los criterios del pacto; es lo que se ancla en la PDA. */
export function hashCriteria(criteria: unknown): string {
  return sha256Hex(canonicalJson(criteria));
}

/**
 * Hash de la evidencia: el veredicto entra en el canonical JSON, de modo que
 * el resultado de la auditoría no puede cambiar sin alterar el anclaje on-chain.
 */
export function evidenceDigest(markdown: string, verdict: unknown): string {
  return sha256Hex(canonicalJson({ markdown, verdict }));
}
