import * as anchor from "@coral-xyz/anchor";
import { AnchorProvider, BN, Program, Wallet } from "@coral-xyz/anchor";
import {
  createMint,
  getAssociatedTokenAddress,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "crypto";
import * as assert from "assert";
import { ChaskiEscrow } from "../target/types/chaski_escrow";

const sha256 = (value: string): number[] =>
  Array.from(createHash("sha256").update(value).digest());

describe("chaski_escrow", () => {
  const provider = anchor.AnchorProvider.env();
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

  const balance = async (address: PublicKey): Promise<number> =>
    Number((await connection.getTokenAccountBalance(address)).value.amount);

  const confirmAirdrop = async (pubkey: PublicKey) => {
    const signature = await connection.requestAirdrop(pubkey, anchor.web3.LAMPORTS_PER_SOL);
    await connection.confirmTransaction(signature, "confirmed");
  };

  const eventData = async <T = any>(signature: string, name: string): Promise<T> => {
    const tx = await connection.getTransaction(signature, {
      maxSupportedTransactionVersion: 0,
    });
    const prefix = "Program data: ";
    for (const log of tx?.meta?.logMessages ?? []) {
      if (!log.startsWith(prefix)) continue;
      try {
        const decoded = program.coder.events.decode(log.slice(prefix.length));
        if (decoded && decoded.name === name) return decoded.data as T;
      } catch {
        // Not an Anchor event log; ignore.
      }
    }
    assert.fail(`Event ${name} was not emitted in ${signature}`);
  };

  const setupPact = async (
    deadlineOffsetSeconds: number,
    verifierKey: PublicKey = verifier.publicKey,
  ) => {
    await mintTo(connection, payer, mint, creatorAta, payer, TOPUP);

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
        pact: pda,
        creator: payer.publicKey,
        worker: worker.publicKey,
        verifierAgent: verifierKey,
        mint,
        creatorAta,
        vault,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        associatedTokenProgram: anchor.utils.token.ASSOCIATED_PROGRAM_ID,
      })
      .rpc();

    return { pactId, pda, vault, deadline };
  };

  before(async () => {
    await confirmAirdrop(payer.publicKey);
    await confirmAirdrop(verifier.publicKey);
    await confirmAirdrop(stranger.publicKey);

    mint = await createMint(connection, payer, payer.publicKey, null, 6);
    creatorAta = (await getOrCreateAssociatedTokenAccount(connection, payer, mint, payer.publicKey))
      .address;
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
    assert.ok("pending" in (account.status as any));
    assert.equal(await balance(vault), AMOUNT);
  });

  it("releases the vault to the worker when the verifier approves", async () => {
    const { pda, vault } = await setupPact(3600);
    const workerAta = (await getOrCreateAssociatedTokenAccount(connection, payer, mint, worker.publicKey))
      .address;

    const signature = await program.methods
      .recordAuditAndRelease(evidenceHash, true)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: verifier.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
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
    const workerAta = (await getOrCreateAssociatedTokenAccount(connection, payer, mint, worker.publicKey))
      .address;

    await assert.rejects(
      program.methods
        .recordAuditAndRelease(evidenceHash, true)
        .accounts({
          pact: pda,
          vault,
          worker: worker.publicKey,
          workerAta,
          signer: stranger.publicKey,
          tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        })
        .signers([stranger])
        .rpc(),
      /6003/,
    );
    assert.equal(await balance(vault), AMOUNT);
  });

  it("records a rejected audit without moving funds", async () => {
    const { pda, vault } = await setupPact(3600);
    const workerAta = (await getOrCreateAssociatedTokenAccount(connection, payer, mint, worker.publicKey))
      .address;
    const rejectHash = sha256("evidence: negative verdict");

    const signature = await program.methods
      .recordAuditAndRelease(rejectHash, false)
      .accounts({
        pact: pda,
        vault,
        worker: worker.publicKey,
        workerAta,
        signer: payer.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
      })
      .rpc();

    const event = await eventData<{ evidenceHash: number[] }>(signature, "AuditRejected");
    assert.deepEqual(Array.from(event.evidenceHash), rejectHash);
    assert.equal(await balance(vault), AMOUNT);
    assert.equal(await balance(workerAta), 0);

    const account = await program.account.pactAccount.fetch(pda);
    assert.ok("pending" in (account.status as any));
    assert.deepEqual(Array.from(account.evidenceHash as any), rejectHash);
  });

  it("refunds the creator after the deadline and blocks a second refund", async () => {
    const { pda, vault } = await setupPact(1);
    const before = await balance(creatorAta);

    await new Promise((resolve) => setTimeout(resolve, 2500));

    const signature = await program.methods
      .refundExpired()
      .accounts({
        pact: pda,
        vault,
        creatorAta,
        creator: payer.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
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
          tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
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
      pact: pda,
      creator: payer.publicKey,
      worker: worker.publicKey,
      verifierAgent: verifier.publicKey,
      mint,
      creatorAta,
      vault,
      rent: anchor.web3.SYSVAR_RENT_PUBKEY,
      systemProgram: anchor.web3.SystemProgram.programId,
      tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
      associatedTokenProgram: anchor.utils.token.ASSOCIATED_PROGRAM_ID,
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
