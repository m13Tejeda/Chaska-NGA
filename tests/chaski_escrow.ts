import * as anchor from "@coral-xyz/anchor";
import { AnchorProvider, BN, Program, Wallet } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createHash } from "crypto";
import * as assert from "assert";
import { ChaskiEscrow } from "../target/types/chaski_escrow";

const sha256 = (value: string): number[] =>
  Array.from(createHash("sha256").update(value).digest());

describe("chaski_escrow", () => {
  const envProvider = anchor.AnchorProvider.env();
  // AnchorProvider.env() fija `processed`; en localnet eso hace que web3.js no
  // detecte un blockhash nuevo y que getTransaction exija un commitment mayor.
  // `Connection.commitment` es solo lectura, así que recreamos el provider.
  const provider = new AnchorProvider(
    new anchor.web3.Connection(envProvider.connection.rpcEndpoint, "confirmed"),
    envProvider.wallet,
    { commitment: "confirmed", preflightCommitment: "confirmed" },
  );
  anchor.setProvider(provider);

  const program = anchor.workspace.ChaskiEscrow as Program<ChaskiEscrow>;
  const connection = provider.connection;
  const payer = (provider.wallet as Wallet).payer;

  const worker = Keypair.generate();
  const verifier = Keypair.generate();
  const stranger = Keypair.generate();

  const criteriaHash = sha256("criteria: entregable v1");
  const evidenceHash = sha256("evidence: firecrawl snapshot ok");
  const AMOUNT = 500_000;
  const TOPUP = 1_000_000;
  let counter = 0;

  let mint: PublicKey;
  let creatorAta: PublicKey;
  let workerAta: PublicKey;

  const balance = async (address: PublicKey): Promise<number> =>
    Number((await connection.getTokenAccountBalance(address)).value.amount);

  const fundFromPayer = async (pubkey: PublicKey) => {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: pubkey,
        lamports: anchor.web3.LAMPORTS_PER_SOL,
      }),
    );
    await provider.sendAndConfirm(tx, [payer]);
  };

  const createAta = async (owner: PublicKey): Promise<PublicKey> => {
    const ata = await getAssociatedTokenAddress(mint, owner);
    const ix = createAssociatedTokenAccountInstruction(payer.publicKey, ata, owner, mint);
    await provider.sendAndConfirm(new Transaction().add(ix), [payer]);
    return ata;
  };

  const topUpCreator = async () => {
    const ix = createMintToInstruction(mint, creatorAta, payer.publicKey, TOPUP);
    await provider.sendAndConfirm(new Transaction().add(ix), [payer]);
  };

  const eventData = async <T = any>(signature: string, name: string): Promise<T> => {
    const tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    const prefix = "Program data: ";
    for (const log of tx?.meta?.logMessages ?? []) {
      if (!log.startsWith(prefix)) continue;
      try {
        const decoded = program.coder.events.decode(log.slice(prefix.length));
        if (decoded && decoded.name.toLowerCase() === name.toLowerCase()) {
          return decoded.data as T;
        }
      } catch {
        // Not an Anchor event log; ignore.
      }
    }
    assert.fail(
      `Event ${name} was not emitted in ${signature}. Logs: ${JSON.stringify(tx?.meta?.logMessages ?? [])}`,
    );
  };

  const setupPact = async (
    deadlineOffsetSeconds: number,
    verifierKey: PublicKey = verifier.publicKey,
  ) => {
    await topUpCreator();

    const pactId = `p-${Date.now().toString(36)}-${counter++}`.slice(0, 32);
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("pact"), payer.publicKey.toBuffer(), Buffer.from(pactId)],
      program.programId,
    );
    const vault = await getAssociatedTokenAddress(mint, pda, true);
    const deadline = new BN(Math.floor(Date.now() / 1000) + deadlineOffsetSeconds);

    await program.methods
      .createPact(pactId, new BN(AMOUNT), deadline, criteriaHash)
      .accounts({
        creator: payer.publicKey,
        worker: worker.publicKey,
        verifierAgent: verifierKey,
        mint,
      })
      .rpc();

    return { pactId, pda, vault, deadline };
  };

  before(async () => {
    // El validator precarga el wallet del provider con SOL; el faucet local
    // tiene rate limit y no es necesario para los firmantes de los tests.
    await fundFromPayer(verifier.publicKey);
    await fundFromPayer(stranger.publicKey);

    mint = await createMint(connection, payer, payer.publicKey, null, 6);
    creatorAta = await createAta(payer.publicKey);
    workerAta = await createAta(worker.publicKey);
  });

  it("creates a funded pact at the expected PDA and stores the criteria hash", async () => {
    const { pda, vault } = await setupPact(3600);
    const account = await program.account.pactAccount.fetch(pda);

    assert.ok(account.creator.equals(payer.publicKey));
    assert.ok(account.worker.equals(worker.publicKey));
    assert.ok(account.verifierAgent.equals(verifier.publicKey));
    assert.ok(account.mint.equals(mint));
    assert.equal(account.amount.toNumber(), AMOUNT);
    assert.deepEqual(Array.from(account.criteriaHash as any), criteriaHash);
    assert.deepEqual(Array.from(account.evidenceHash as any), Array(32).fill(0));
    assert.ok("funded" in (account.status as any));
    assert.equal(await balance(vault), AMOUNT);
  });

  it("releases the vault to the worker when the verifier approves", async () => {
    const { pda, vault } = await setupPact(3600);

    const signature = await program.methods
      .recordAuditAndRelease(evidenceHash, true)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: verifier.publicKey,
      })
      .signers([verifier])
      .rpc();

    const event = await eventData<{ amount: BN; evidenceHash: number[] }>(signature, "PactReleased");
    assert.equal(Number(event.amount), AMOUNT);
    assert.deepEqual(Array.from(event.evidenceHash), evidenceHash);
    assert.equal(await balance(vault), 0);
    assert.equal(await balance(workerAta), AMOUNT);

    const account = await program.account.pactAccount.fetch(pda);
    assert.ok("released" in (account.status as any));
    assert.deepEqual(Array.from(account.evidenceHash as any), evidenceHash);
  });

  it("rejects a signature from an unknown verifier and keeps funds locked", async () => {
    const { pda, vault } = await setupPact(3600);

    await assert.rejects(
      program.methods
        .recordAuditAndRelease(evidenceHash, true)
        .accounts({
          pact: pda,
          vault,
          worker: worker.publicKey,
          workerAta,
          signer: stranger.publicKey,
        })
        .signers([stranger])
        .rpc(),
      /6003/,
    );
    assert.equal(await balance(vault), AMOUNT);
  });

  it("records a rejected audit without moving funds and then releases on re-audit", async () => {
    const { pda, vault } = await setupPact(3600);
    const rejectHash = sha256("evidence: negative verdict - missing whatsapp button");
    const approvedHash = sha256("evidence: positive verdict - fixed landing page");
    const workerBefore = await balance(workerAta);

    const rejectSig = await program.methods
      .recordAuditAndRelease(rejectHash, false)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: verifier.publicKey,
      })
      .signers([verifier])
      .rpc();

    const rejectEvent = await eventData<{ evidenceHash: number[] }>(rejectSig, "AuditRejected");
    assert.deepEqual(Array.from(rejectEvent.evidenceHash), rejectHash);
    assert.equal(await balance(vault), AMOUNT);
    assert.equal(await balance(workerAta), workerBefore);

    const afterReject = await program.account.pactAccount.fetch(pda);
    assert.ok("rejectedAudit" in (afterReject.status as any));
    assert.deepEqual(Array.from(afterReject.evidenceHash as any), rejectHash);

    // Re-audit after freelancer fixes the missing requirement: must succeed and release!
    const releaseSig = await program.methods
      .recordAuditAndRelease(approvedHash, true)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: verifier.publicKey,
      })
      .signers([verifier])
      .rpc();

    const releaseEvent = await eventData<{ amount: BN; evidenceHash: number[] }>(
      releaseSig,
      "PactReleased",
    );
    assert.equal(Number(releaseEvent.amount), AMOUNT);
    assert.deepEqual(Array.from(releaseEvent.evidenceHash), approvedHash);
    assert.equal(await balance(vault), 0);
    assert.equal(await balance(workerAta), workerBefore + AMOUNT);

    const afterRelease = await program.account.pactAccount.fetch(pda);
    assert.ok("released" in (afterRelease.status as any));
    assert.deepEqual(Array.from(afterRelease.evidenceHash as any), approvedHash);
  });

  it("freezes unilateral refund when marked disputed and resolves via verifier", async () => {
    const { pda, vault } = await setupPact(2);

    const disputeSig = await program.methods
      .markDisputed()
      .accounts({
        pact: pda,
        caller: worker.publicKey,
      })
      .signers([worker])
      .rpc();

    await eventData(disputeSig, "PactDisputed");
    const disputed = await program.account.pactAccount.fetch(pda);
    assert.ok("disputed" in (disputed.status as any));

    await new Promise((resolve) => setTimeout(resolve, 4000));

    // Even after deadline, unilateral refund_expired is blocked while Disputed
    await assert.rejects(
      program.methods
        .refundExpired()
        .accounts({
          pact: pda,
          vault,
          creatorAta,
          creator: payer.publicKey,
        })
        .rpc(),
      /6005/,
    );

    // Verifier resolves the dispute in favor of worker
    await program.methods
      .recordAuditAndRelease(evidenceHash, true)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: verifier.publicKey,
      })
      .signers([verifier])
      .rpc();

    assert.equal(await balance(vault), 0);
  });

  it("refunds the creator after the deadline and blocks a second refund", async () => {
    const { pda, vault } = await setupPact(1);
    const before = await balance(creatorAta);

    await new Promise((resolve) => setTimeout(resolve, 5000));

    const signature = await program.methods
      .refundExpired()
      .accounts({
        pact: pda,
        vault,
        creatorAta,
        creator: payer.publicKey,
      })
      .rpc();

    const event = await eventData<{ amount: BN }>(signature, "PactRefunded");
    assert.equal(Number(event.amount), AMOUNT);
    assert.equal(await balance(vault), 0);
    assert.equal(await balance(creatorAta), before + AMOUNT);

    const account = await program.account.pactAccount.fetch(pda);
    assert.ok("refunded" in (account.status as any));

    await assert.rejects(
      program.methods
        .refundExpired()
        .accounts({
          pact: pda,
          vault,
          creatorAta,
          creator: payer.publicKey,
        })
        .rpc(),
      /6005/,
    );
  });

  it("rejects zero amounts and past deadlines at creation", async () => {
    const pactId = `bad-${Date.now().toString(36)}`.slice(0, 32);
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("pact"), payer.publicKey.toBuffer(), Buffer.from(pactId)],
      program.programId,
    );
    const vault = await getAssociatedTokenAddress(mint, pda, true);
    const now = Math.floor(Date.now() / 1000);
    const accounts = {
      creator: payer.publicKey,
      worker: worker.publicKey,
      verifierAgent: verifier.publicKey,
      mint,
    };

    await assert.rejects(
      program.methods
        .createPact(pactId, new BN(0), new BN(now + 3600), criteriaHash)
        .accounts(accounts)
        .rpc(),
      /6001/,
    );
    await assert.rejects(
      program.methods
        .createPact(pactId, new BN(AMOUNT), new BN(now - 10), criteriaHash)
        .accounts(accounts)
        .rpc(),
      /6002/,
    );
  });
});
