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
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { config } from "../config";
import { bytesToHex, canonicalJson, hexToBytes, sha256Hex } from "./hash";

const TARGET_IDL_PATH = path.resolve(__dirname, "../../../../target/idl/chaski_escrow.json");
const BUNDLED_IDL_PATH = path.resolve(__dirname, "../idl/chaski_escrow.json");
const DIST_SRC_IDL_PATH = path.resolve(__dirname, "../../src/idl/chaski_escrow.json");

export function resolveIdlPath(): string {
  if (fs.existsSync(TARGET_IDL_PATH)) return TARGET_IDL_PATH;
  if (fs.existsSync(BUNDLED_IDL_PATH)) return BUNDLED_IDL_PATH;
  if (fs.existsSync(DIST_SRC_IDL_PATH)) return DIST_SRC_IDL_PATH;
  return TARGET_IDL_PATH;
}

/** ID del programa desplegado; se usa si PROGRAM_ID no está definido en el entorno. */
export const PROGRAM_ID = config.programId || "Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a";

export function isLocalDemoMode(): boolean {
  return process.env.CHASKI_DEMO_MODE === "local";
}

interface SimulatedChainPact {
  pda: string;
  pactId: string;
  creator: string;
  worker: string;
  verifierAgent: string;
  mint: string;
  amount: string;
  deadline: number;
  criteriaHash: string;
  evidenceHash: string;
  status: "funded" | "rejectedaudit" | "released" | "refunded" | "disputed";
  signature: string;
}

const localChain = new Map<string, SimulatedChainPact>();
let demoVerifier: Keypair | null = null;

function getDemoVerifier(): Keypair {
  if (!demoVerifier) demoVerifier = Keypair.generate();
  return demoVerifier;
}

function fakeTxSignature(seed: string): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const digest = Buffer.from(sha256Hex(`${seed}:${Date.now()}`), "hex");
  let out = "";
  for (let i = 0; i < 64; i++) {
    out += alphabet[digest[i % digest.length] % alphabet.length];
  }
  return out;
}

export function connection(): Connection {
  return new Connection(config.solanaRpcUrl, config.commitment);
}

let verifier: Keypair | null = null;
export function verifierKeypair(): Keypair {
  if (isLocalDemoMode() && !fs.existsSync(config.verifierKeypairPath)) {
    return getDemoVerifier();
  }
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
  if (isLocalDemoMode()) return;
  const idlPath = resolveIdlPath();
  if (!fs.existsSync(idlPath)) throw new Error("Falta chaski_escrow.json IDL: ejecuta anchor build");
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
/** Carga el IDL compilado de target/idl o el IDL empaquetado de apps/api/src/idl. */
export function program(): Program {
  if (!programInstance) {
    const idlPath = resolveIdlPath();
    if (!fs.existsSync(idlPath)) throw new Error("Falta chaski_escrow.json IDL: ejecuta anchor build");
    const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as Idl;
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

/** Prepara la tx de creación para que la firme Mobile Wallet Adapter / Pollar en el móvil. */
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

  if (isLocalDemoMode()) {
    const sig = fakeTxSignature(`create:${params.pactId}`);
    localChain.set(pda.toBase58(), {
      pda: pda.toBase58(),
      pactId: params.pactId,
      creator: creator.toBase58(),
      worker: worker.toBase58(),
      verifierAgent: verifierAgent.toBase58(),
      mint: mint.toBase58(),
      amount: String(params.amount),
      deadline: Number(params.deadline),
      criteriaHash: params.criteriaHash,
      evidenceHash: "00".repeat(32),
      status: "funded",
      signature: sig,
    });
    const dummyBlockhash = "11111111111111111111111111111111";
    const dummyTx = new Transaction({ feePayer: creator, recentBlockhash: dummyBlockhash });
    return {
      transaction: dummyTx.serialize({ verifySignatures: false }).toString("base64"),
      pda: pda.toBase58(),
      vault: vault.toBase58(),
      verifierAgent: verifierAgent.toBase58(),
      blockhash: dummyBlockhash,
    };
  }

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
export async function submitSignedTransaction(base64: string, pactPda?: string): Promise<string> {
  if (isLocalDemoMode()) {
    const sig = fakeTxSignature(`submit:${base64.slice(0, 24)}`);
    if (pactPda && localChain.has(pactPda)) {
      const existing = localChain.get(pactPda)!;
      existing.signature = sig;
    }
    return sig;
  }
  const raw = Buffer.from(base64, "base64");
  return connection().sendRawTransaction(raw, { skipPreflight: false });
}

interface PactOnChain {
  creator: PublicKey | string;
  worker: PublicKey | string;
  mint: PublicKey | string;
  status?: unknown;
}

async function loadOnChain(pda: string): Promise<{ account: PactOnChain; key: PublicKey }> {
  const key = new PublicKey(pda);
  const accounts = program().account as unknown as Record<string, { fetch: (key: PublicKey) => Promise<unknown> }>;
  // En Anchor 0.32 el struct Rust `PactAccount` se expone como `accounts.pactAccount`.
  const fetcher = accounts.pactAccount ?? accounts.pact;
  if (!fetcher) throw new Error("El IDL no define la cuenta pactAccount");
  const account = (await fetcher.fetch(key)) as PactOnChain;
  return { account, key };
}

/** El backend es el verifier: firma y envía directamente release/reject. */
export async function recordAudit(
  pda: string,
  evidenceHash: string,
  approved: boolean,
  fallbackMeta?: { pactId?: string; creator?: string; worker?: string; amount?: string; criteriaHash?: string },
): Promise<string> {
  if (isLocalDemoMode()) {
    let entry = localChain.get(pda);
    if (!entry) {
      entry = {
        pda,
        pactId: fallbackMeta?.pactId ?? "demo-pacto",
        creator: fallbackMeta?.creator ?? "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
        worker: fallbackMeta?.worker ?? "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        verifierAgent: verifierPublicKey(),
        mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
        amount: fallbackMeta?.amount ?? "120000000",
        deadline: Math.floor(Date.now() / 1000) + 172_800,
        criteriaHash: fallbackMeta?.criteriaHash ?? "00".repeat(32),
        evidenceHash,
        status: "funded",
        signature: fakeTxSignature(`hydrate:${pda}`),
      };
      localChain.set(pda, entry);
    }
    entry.evidenceHash = evidenceHash;
    entry.status = approved ? "released" : "rejectedaudit";
    entry.signature = fakeTxSignature(`audit:${pda}:${approved}:${evidenceHash}`);
    return entry.signature;
  }

  const { account, key } = await loadOnChain(pda);
  const mint = new PublicKey(account.mint);
  const worker = new PublicKey(account.worker);
  const vault = vaultFor(key, mint);
  const workerAta = getAssociatedTokenAddressSync(mint, worker, false);
  const verifierKp = verifierKeypair();

  // Garantiza que la ATA del worker exista antes de liberar o auditar, evitando AccountNotInitialized.
  const ensureWorkerAtaIx = createAssociatedTokenAccountIdempotentInstruction(
    verifierKp.publicKey,
    workerAta,
    worker,
    mint,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  return program().methods
    .recordAuditAndRelease(hexToBytes(evidenceHash), approved)
    .accounts({
      pact: key,
      vault,
      worker,
      workerAta,
      signer: verifierKp.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .preInstructions([ensureWorkerAtaIx])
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
  fallbackHydrate?: { status?: string; evidenceHash?: string | null; criteriaHash?: string; amount?: string },
): Promise<PactOnChainView> {
  const { pda } = derivePact(creator, pactId);

  if (isLocalDemoMode()) {
    const defaultMint = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
    const entry = localChain.get(pda.toBase58());
    if (!entry) {
      const mint = new PublicKey(defaultMint);
      return {
        pda: pda.toBase58(),
        status: (fallbackHydrate?.status ?? "funded").toLowerCase(),
        evidenceHash: fallbackHydrate?.evidenceHash ?? "00".repeat(32),
        criteriaHash: fallbackHydrate?.criteriaHash ?? "00".repeat(32),
        amount: fallbackHydrate?.amount ?? "0",
        mint: defaultMint,
        vault: vaultFor(pda, mint).toBase58(),
        signature: fallbackSignature,
      };
    }
    const mint = new PublicKey(entry.mint);
    return {
      pda: entry.pda,
      status: entry.status,
      evidenceHash: entry.evidenceHash,
      criteriaHash: entry.criteriaHash,
      amount: entry.amount,
      mint: entry.mint,
      vault: vaultFor(pda, mint).toBase58(),
      signature: entry.signature ?? fallbackSignature,
    };
  }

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
  if (isLocalDemoMode()) {
    const entry = localChain.get(pda);
    if (!entry) throw new Error(`PDA ${pda} no encontrado`);
    if (entry.status === "disputed") throw new Error("El pacto está en disputa y no admite reembolso unilateral");
    entry.status = "refunded";
    entry.signature = fakeTxSignature(`refund:${pda}`);
    const dummyBlockhash = "11111111111111111111111111111111";
    const dummyTx = new Transaction({
      feePayer: new PublicKey(entry.creator),
      recentBlockhash: dummyBlockhash,
    });
    return { transaction: dummyTx.serialize({ verifySignatures: false }).toString("base64"), blockhash: dummyBlockhash };
  }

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

/** Disputa: congela el reembolso unilateral antes del vencimiento. */
export async function prepareMarkDisputed(
  pda: string,
  callerWallet: string,
): Promise<{ transaction: string; blockhash: string }> {
  const caller = new PublicKey(callerWallet);
  if (isLocalDemoMode()) {
    const entry = localChain.get(pda);
    if (!entry) throw new Error(`PDA ${pda} no encontrado`);
    entry.status = "disputed";
    entry.signature = fakeTxSignature(`dispute:${pda}`);
    const dummyBlockhash = "11111111111111111111111111111111";
    const dummyTx = new Transaction({ feePayer: caller, recentBlockhash: dummyBlockhash });
    return { transaction: dummyTx.serialize({ verifySignatures: false }).toString("base64"), blockhash: dummyBlockhash };
  }

  const key = new PublicKey(pda);
  const instruction = await program().methods.markDisputed().accounts({
    pact: key,
    caller,
  }).instruction();
  const tx = new Transaction().add(instruction);
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  tx.feePayer = caller;
  tx.recentBlockhash = blockhash;
  return { transaction: tx.serialize({ verifySignatures: false }).toString("base64"), blockhash };
}
