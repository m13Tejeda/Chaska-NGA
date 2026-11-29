/**
 * Fachada pública de servicios: un proveedor = un módulo.
 * El resto del backend importa desde aquí (o desde el módulo canónico), nunca el SDK del proveedor.
 */
export * as solana from "./solana";
export * as supabase from "./supabase";
export * as firecrawl from "./firecrawl";
export * as elevenlabs from "./elevenlabs";
export * as ai from "./ai";
