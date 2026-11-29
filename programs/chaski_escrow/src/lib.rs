use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a");

pub const MAX_PACT_ID_LEN: usize = 32;
pub const HASH_LEN: usize = 32;

#[program]
pub mod chaski_escrow {
    use super::*;

    /// Creates a pact PDA and funds its vault from the creator's token account.
    /// `verifier_agent` is taken from the accounts list; pass the backend signer
    /// pubkey, or the creator itself for manual-release mode.
    pub fn create_pact(
        ctx: Context<CreatePact>,
        pact_id: String,
        amount: u64,
        deadline: i64,
        criteria_hash: [u8; HASH_LEN],
    ) -> Result<()> {
        require!(!pact_id.is_empty() && pact_id.len() <= MAX_PACT_ID_LEN, EscrowError::InvalidPactId);
        require!(amount > 0, EscrowError::InvalidAmount);
        require!(deadline > Clock::get()?.unix_timestamp, EscrowError::InvalidDeadline);
        require!(criteria_hash != [0u8; HASH_LEN], EscrowError::InvalidCriteriaHash);
        require!(
            ctx.accounts.worker.key() != ctx.accounts.creator.key(),
            EscrowError::InvalidWorker
        );

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.creator_ata.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.creator.to_account_info(),
                },
            ),
            amount,
        )?;

        let pact = &mut ctx.accounts.pact;
        pact.pact_id = pact_id.clone();
        pact.creator = ctx.accounts.creator.key();
        pact.worker = ctx.accounts.worker.key();
        pact.verifier_agent = ctx.accounts.verifier_agent.key();
        pact.mint = ctx.accounts.mint.key();
        pact.amount = amount;
        pact.deadline = deadline;
        pact.criteria_hash = criteria_hash;
        pact.evidence_hash = [0u8; HASH_LEN];
        pact.status = PactStatus::Funded;
        pact.bump = ctx.bumps.pact;

        emit!(PactCreated {
            pact_id,
            pact: pact.key(),
            creator: pact.creator,
            worker: pact.worker,
            amount,
            deadline,
        });
        Ok(())
    }

    /// Records an audit result. Approved audits release the full vault to the
    /// worker; rejected audits keep the funds escrowed and emit `AuditRejected`.
    /// Re-audits are allowed after `RejectedAudit` once the worker fixes missing items,
    /// and `Disputed` pacts can also be resolved by the authorized signer.
    pub fn record_audit_and_release(
        ctx: Context<RecordAuditAndRelease>,
        evidence_hash: [u8; HASH_LEN],
        approved: bool,
    ) -> Result<()> {
        let pact = &mut ctx.accounts.pact;
        let signer_key = ctx.accounts.signer.key();
        require!(
            signer_key == pact.verifier_agent || signer_key == pact.creator,
            EscrowError::UnauthorizedSigner
        );
        require!(
            matches!(
                pact.status,
                PactStatus::Funded | PactStatus::RejectedAudit | PactStatus::Disputed
            ),
            EscrowError::InvalidStatus
        );
        require!(evidence_hash != [0u8; HASH_LEN], EscrowError::InvalidEvidenceHash);

        pact.evidence_hash = evidence_hash;
        let pact_key = pact.key();
        let creator = pact.creator;
        let worker = pact.worker;
        let amount = pact.amount;
        let pact_id = pact.pact_id.clone();
        let bump = [pact.bump];

        if approved {
            let signer_seeds: &[&[&[u8]]] = &[&[
                b"pact",
                creator.as_ref(),
                pact_id.as_bytes(),
                &bump,
            ]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.worker_ata.to_account_info(),
                        authority: pact.to_account_info(),
                    },
                    signer_seeds,
                ),
                amount,
            )?;
            pact.status = PactStatus::Released;
            emit!(PactReleased {
                pact_id,
                pact: pact_key,
                worker,
                amount,
                evidence_hash,
                timestamp: Clock::get()?.unix_timestamp,
            });
        } else {
            pact.status = PactStatus::RejectedAudit;
            emit!(AuditRejected {
                pact_id,
                pact: pact_key,
                verifier: signer_key,
                evidence_hash,
                timestamp: Clock::get()?.unix_timestamp,
            });
        }
        Ok(())
    }

    /// Returns all funds to the creator after the deadline. Only the creator
    /// may call it, and only while the pact is still funded or in `RejectedAudit`
    /// (never when `Released`, `Refunded`, or frozen in `Disputed`).
    pub fn refund_expired(ctx: Context<RefundExpired>) -> Result<()> {
        let pact = &mut ctx.accounts.pact;
        require!(
            Clock::get()?.unix_timestamp > pact.deadline,
            EscrowError::NotExpired
        );
        require!(
            matches!(pact.status, PactStatus::Funded | PactStatus::RejectedAudit),
            EscrowError::InvalidStatus
        );

        let pact_id = pact.pact_id.clone();
        let pact_key = pact.key();
        let creator = pact.creator;
        let amount = pact.amount;
        let bump = [pact.bump];
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"pact",
            creator.as_ref(),
            pact_id.as_bytes(),
            &bump,
        ]];

        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.creator_ata.to_account_info(),
                    authority: pact.to_account_info(),
                },
                signer_seeds,
            ),
            amount,
        )?;

        pact.status = PactStatus::Refunded;
        emit!(PactRefunded {
            pact_id,
            pact: pact_key,
            creator,
            amount,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Marks an active pact as `Disputed` before the deadline, freezing unilateral
    /// `refund_expired` calls until resolved via `record_audit_and_release`.
    pub fn mark_disputed(ctx: Context<MarkDisputed>) -> Result<()> {
        let pact = &mut ctx.accounts.pact;
        let caller_key = ctx.accounts.caller.key();
        require!(
            caller_key == pact.creator || caller_key == pact.worker,
            EscrowError::UnauthorizedSigner
        );
        require!(
            Clock::get()?.unix_timestamp <= pact.deadline,
            EscrowError::AlreadyExpired
        );
        require!(
            matches!(pact.status, PactStatus::Funded | PactStatus::RejectedAudit),
            EscrowError::InvalidStatus
        );

        pact.status = PactStatus::Disputed;
        emit!(PactDisputed {
            pact_id: pact.pact_id.clone(),
            pact: pact.key(),
            caller: caller_key,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(pact_id: String)]
pub struct CreatePact<'info> {
    #[account(
        init,
        payer = creator,
        space = 8 + PactAccount::INIT_SPACE,
        seeds = [b"pact", creator.key().as_ref(), pact_id.as_bytes()],
        bump
    )]
    pub pact: Account<'info, PactAccount>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: only its pubkey is stored as the beneficiary.
    pub worker: UncheckedAccount<'info>,
    /// CHECK: only its pubkey is stored as the authorized off-chain verifier.
    pub verifier_agent: UncheckedAccount<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        init_if_needed,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = creator
    )]
    pub creator_ata: Account<'info, TokenAccount>,
    #[account(
        init,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = pact
    )]
    pub vault: Account<'info, TokenAccount>,
    pub rent: Sysvar<'info, Rent>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

#[derive(Accounts)]
pub struct RecordAuditAndRelease<'info> {
    #[account(mut)]
    pub pact: Account<'info, PactAccount>,
    #[account(
        mut,
        constraint = vault.mint == pact.mint @ EscrowError::InvalidMint,
        constraint = vault.owner == pact.key() @ EscrowError::InvalidVault
    )]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: must match `pact.worker`.
    #[account(constraint = worker.key() == pact.worker @ EscrowError::InvalidWorker)]
    pub worker: UncheckedAccount<'info>,
    #[account(
        mut,
        constraint = worker_ata.mint == pact.mint @ EscrowError::InvalidMint,
        constraint = worker_ata.owner == worker.key() @ EscrowError::InvalidWorkerAta
    )]
    pub worker_ata: Account<'info, TokenAccount>,
    pub signer: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct RefundExpired<'info> {
    #[account(mut)]
    pub pact: Account<'info, PactAccount>,
    #[account(
        mut,
        constraint = vault.mint == pact.mint @ EscrowError::InvalidMint,
        constraint = vault.owner == pact.key() @ EscrowError::InvalidVault
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = creator_ata.mint == pact.mint @ EscrowError::InvalidMint,
        constraint = creator_ata.owner == creator.key() @ EscrowError::InvalidCreatorAta
    )]
    pub creator_ata: Account<'info, TokenAccount>,
    #[account(constraint = creator.key() == pact.creator @ EscrowError::UnauthorizedSigner)]
    pub creator: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MarkDisputed<'info> {
    #[account(mut)]
    pub pact: Account<'info, PactAccount>,
    pub caller: Signer<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct PactAccount {
    #[max_len(32)]
    pub pact_id: String,
    pub creator: Pubkey,
    pub worker: Pubkey,
    pub verifier_agent: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub deadline: i64,
    pub criteria_hash: [u8; HASH_LEN],
    pub evidence_hash: [u8; HASH_LEN],
    pub status: PactStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum PactStatus {
    Funded,
    RejectedAudit,
    Released,
    Refunded,
    Disputed,
}

#[event]
pub struct PactCreated {
    pub pact_id: String,
    pub pact: Pubkey,
    pub creator: Pubkey,
    pub worker: Pubkey,
    pub amount: u64,
    pub deadline: i64,
}

#[event]
pub struct PactReleased {
    pub pact_id: String,
    pub pact: Pubkey,
    pub worker: Pubkey,
    pub amount: u64,
    pub evidence_hash: [u8; HASH_LEN],
    pub timestamp: i64,
}

#[event]
pub struct AuditRejected {
    pub pact_id: String,
    pub pact: Pubkey,
    pub verifier: Pubkey,
    pub evidence_hash: [u8; HASH_LEN],
    pub timestamp: i64,
}

#[event]
pub struct PactRefunded {
    pub pact_id: String,
    pub pact: Pubkey,
    pub creator: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct PactDisputed {
    pub pact_id: String,
    pub pact: Pubkey,
    pub caller: Pubkey,
    pub timestamp: i64,
}

#[error_code]
pub enum EscrowError {
    #[msg("Pact id must be 1..=32 bytes")]
    InvalidPactId,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Deadline must be in the future")]
    InvalidDeadline,
    #[msg("Signer is not authorized for this pact operation")]
    UnauthorizedSigner,
    #[msg("Pact has not expired yet")]
    NotExpired,
    #[msg("Pact status does not allow this operation")]
    InvalidStatus,
    #[msg("Worker must be different from creator and match the pact")]
    InvalidWorker,
    #[msg("Criteria hash cannot be all zeros")]
    InvalidCriteriaHash,
    #[msg("Token mint does not match the pact")]
    InvalidMint,
    #[msg("Vault does not belong to this pact")]
    InvalidVault,
    #[msg("Worker token account does not match the pact worker")]
    InvalidWorkerAta,
    #[msg("Creator token account does not match the pact creator")]
    InvalidCreatorAta,
    #[msg("Evidence hash cannot be all zeros")]
    InvalidEvidenceHash,
    #[msg("Pact has already expired")]
    AlreadyExpired,
}
