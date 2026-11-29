import fs from "fs";
import path from "path";
import { Program, AnchorProvider, type Idl, type Provider, type Wallet } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  VersionedTransaction,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { config } from "../config";
import { bytesToHex, canonicalJson, hexToBytes, sha256Hex } from "./hash";

const IDL_PATH = path.resolve(__dirname, "../../../../target/idl/chaski_escrow.json");
/** ID del programa desplegado; se usa si PROGRAM_ID no está definido en el entorno. */
export const PROGRAM_ID = config.programId || "Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a";

export function connection(): Connection {
  return new Connection(config.solanaRpcUrl, config.commitment);
}

let verifier: Keypair | null = null;
export function verifierKeypair(): Keypair {
  if (!fs.existsSync(config.verifierKeypairPath)) {
    throw new Error(`No existe VERIFIER_KEYPAIR_PATH (${path.basename(config.verifierKeypairPath)})`);
  }
  if (!verifier) {
    const secret = JSON.parse(fs.readFileSync(config.verifierKeypairPath, "utf8")) as number[];
    verifier = Keypair.fromSecretKey(Uint8Array.from(secret));
  }
  return verifier;
}

export function verifierPublicKey(): string {
  return verifierKeypair().publicKey.toBase58();
}

/** Chequea prerequisites sin imprimir rutas secretas ni claves. */
export function assertChainReady(): void {
  if (!fs.existsSync(IDL_PATH)) throw new Error("Falta target/idl/chaski_escrow.json: ejecuta anchor build");
  verifierKeypair();
}

function provider(): Provider {
  return new AnchorProvider(connection(), new NodeWallet(verifierKeypair()), {
    commitment: config.commitment,
  });
}

class NodeWallet implements Wallet {
  constructor(readonly payer: Keypair) {}
  get publicKey(): PublicKey { return this.payer.publicKey; }
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    return Promise.resolve(txs.map((tx) => this.signOne(tx)));
  }
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    return Promise.resolve(this.signOne(tx));
  }
  private signOne<T extends Transaction | VersionedTransaction>(tx: T): T {
    if (tx instanceof VersionedTransaction) tx.sign([this.payer]);
    else tx.sign(this.payer);
    return tx;
  }
}

let programInstance: Program | null = null;
/** El IDL lo genera `anchor build` en Fase 1; no se inventa. */
export function program(): Program {
  if (!programInstance) {
    if (!fs.existsSync(IDL_PATH)) throw new Error("Falta target/idl/chaski_escrow.json: ejecuta anchor build");
    const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8")) as Idl;
    (idl as Idl & { address: string }).address = PROGRAM_ID;
    programInstance = new Program(idl, provider());
  }
  return programInstance;
}

export function derivePact(creator: string, pactId: string): { pda: PublicKey; bump: number } {
  const [pda, bump] = PublicKey.findProgramAddressSync(
    [Buffer.from("pact"), new PublicKey(creator).toBuffer(), Buffer.from(pactId, "utf8")],
    new PublicKey(PROGRAM_ID),
  );
  return { pda, bump };
}

export function vaultFor(pda: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, pda, true);
}

interface PrepareParams {
  pactId: string;
  creator: string;
  worker: string;
  mint: string;
  amount: number | string;
  deadline: number | string;
  criteriaHash: string;
}

/** Prepara la tx de creación para que la firme Mobile Wallet Adapter en el móvil. */
export async function prepareCreatePact(params: PrepareParams): Promise<{
  transaction: string;
  pda: string;
  vault: string;
  verifierAgent: string;
  blockhash: string;
}> {
  const creator = new PublicKey(params.creator);
  const worker = new PublicKey(params.worker);
  const mint = new PublicKey(params.mint);
  const { pda } = derivePact(params.creator, params.pactId);
  const vault = vaultFor(pda, mint);
  const creatorAta = getAssociatedTokenAddressSync(mint, creator, false);
  const verifierAgent = verifierKeypair().publicKey;

  const instruction = await program().methods
    .createPact(
      params.pactId,
      BigInt(params.amount),
      BigInt(params.deadline),
      hexToBytes(params.criteriaHash),
    )
    .accounts({
      pact: pda,
      creator,
      worker,
      verifierAgent,
      mint,
      creatorAta,
      vault,
      rent: SYSVAR_RENT_PUBKEY,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .instruction();

  const tx = new Transaction().add(instruction);
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  tx.feePayer = creator;
  tx.recentBlockhash = blockhash;
  return {
    transaction: tx.serialize({ verifySignatures: false }).toString("base64"),
    pda: pda.toBase58(),
    vault: vault.toBase58(),
    verifierAgent: verifierAgent.toBase58(),
    blockhash,
  };
}

/** Envía la transacción ya firmada por MWA (el backend nunca tiene la clave del creador). */
export async function submitSignedTransaction(base64: string): Promise<string> {
  const raw = Buffer.from(base64, "base64");
  return connection().sendRawTransaction(raw, { skipPreflight: false });
}

interface PactOnChain {
  creator: PublicKey | string;
  worker: PublicKey | string;
  mint: PublicKey | string;
}

async function loadOnChain(pda: string): Promise<{ account: PactOnChain; key: PublicKey }> {
  const key = new PublicKey(pda);
  const accounts = program().account as unknown as Record<string, { fetch: (key: PublicKey) => Promise<unknown> }>;
  const account = (await accounts.pact.fetch(key)) as PactOnChain;
  return { account, key };
}

/** El backend es el verifier: firma y envía directamente release/reject. */
export async function recordAudit(pda: string, evidenceHash: string, approved: boolean): Promise<string> {
  const { account, key } = await loadOnChain(pda);
  const mint = new PublicKey(account.mint);
  const worker = new PublicKey(account.worker);
  const vault = vaultFor(key, mint);
  const workerAta = getAssociatedTokenAddressSync(mint, worker, false);
  return program().methods
    .recordAuditAndRelease(hexToBytes(evidenceHash), approved)
    .accounts({
      pact: key,
      vault,
      worker,
      workerAta,
      signer: verifierKeypair().publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc({ commitment: config.commitment });
}

/** Nombre explícito del instruction de Anchor (record_audit_and_release). */
export const recordAuditAndRelease = recordAudit;

export interface PactOnChainView {
  pda: string;
  status: string;
  evidenceHash: string;
  criteriaHash: string;
  amount: string;
  mint: string;
  vault: string;
  signature: string | null;
}

function statusName(value: unknown): string {
  if (typeof value === "string") return value.toLowerCase();
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)[0]?.toLowerCase() ?? "unknown";
  }
  return "unknown";
}

function hashHex(value: unknown): string {
  if (value instanceof Uint8Array) return bytesToHex(value);
  if (Array.isArray(value)) return bytesToHex(Uint8Array.from(value as number[]));
  return typeof value === "string" ? value : bytesToHex(new Uint8Array(32));
}

function pubkeyText(value: unknown): string {
  if (value && typeof (value as PublicKey).toBase58 === "function") {
    return (value as PublicKey).toBase58();
  }
  return String(value ?? "");
}

/** Deriva ["pact", creator, pactId], lee la cuenta y prepara la respuesta pública. */
export async function fetchPactOnChain(
  creator: string,
  pactId: string,
  fallbackSignature: string | null = null,
): Promise<PactOnChainView> {
  const { pda } = derivePact(creator, pactId);
  const accounts = program().account as unknown as Record<
    string,
    { fetch: (key: PublicKey) => Promise<Record<string, unknown>> }
  >;
  const account = await accounts.pactAccount.fetch(pda);
  const mint = new PublicKey(pubkeyText(account.mint));
  let signature = fallbackSignature;
  if (!signature) {
    signature = await connection()
      .getSignaturesForAddress(pda, { limit: 1 })
      .then((entries) => entries[0]?.signature ?? null)
      .catch(() => null);
  }
  return {
    pda: pda.toBase58(),
    status: statusName(account.status),
    evidenceHash: hashHex(account.evidenceHash),
    criteriaHash: hashHex(account.criteriaHash),
    amount: String(account.amount ?? "0"),
    mint: mint.toBase58(),
    vault: vaultFor(pda, mint).toBase58(),
    signature,
  };
}

/**
 * Recalcula el hash canónico { markdown, verdict } desde el snapshot guardado.
 * Acepta también snapshots planos (SHA-256 directo) por compatibilidad.
 */
export function snapshotEvidenceHash(bytes: Buffer): string {
  const text = bytes.toString("utf8");
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed.markdown === "string" && parsed.verdict && typeof parsed.verdict === "object") {
      return sha256Hex(canonicalJson({ markdown: parsed.markdown, verdict: parsed.verdict }));
    }
  } catch {
    // Contenido no-JSON: se compara por hash directo.
  }
  return sha256Hex(bytes);
}

/** Reembolso: lo firma el creador en el móvil, aquí solo se prepara. */
export async function prepareRefund(pda: string): Promise<{ transaction: string; blockhash: string }> {
  const { account, key } = await loadOnChain(pda);
  const creator = new PublicKey(account.creator);
  const mint = new PublicKey(account.mint);
  const vault = vaultFor(key, mint);
  const creatorAta = getAssociatedTokenAddressSync(mint, creator, false);
  const instruction = await program().methods.refundExpired().accounts({
    pact: key,
    vault,
    creatorAta,
    creator,
    tokenProgram: TOKEN_PROGRAM_ID,
  }).instruction();
  const tx = new Transaction().add(instruction);
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  tx.feePayer = creator;
  tx.recentBlockhash = blockhash;
  return { transaction: tx.serialize({ verifySignatures: false }).toString("base64"), blockhash };
}
