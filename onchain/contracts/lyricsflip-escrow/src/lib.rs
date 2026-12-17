#![no_std]

mod errors;
mod events;
mod types;

#[cfg(any(test, feature = "testutils"))]
pub mod testutils;

#[cfg(test)]
mod test;

pub use errors::Error;
pub use types::{Config, Round, RoundStatus};

use events::{Cancelled, Claimed, Deposited, EscrowRoundCreated, Locked, Refunded, Settled, Swept};
use soroban_sdk::{contract, contractimpl, symbol_short, token, Address, Env, Map, Vec};

const CONFIG: soroban_sdk::Symbol = symbol_short!("CONFIG");
const ROUND: soroban_sdk::Symbol = symbol_short!("ROUND");
const OUTSTANDING: soroban_sdk::Symbol = symbol_short!("OUTSTND");
const REMAINDER: soroban_sdk::Symbol = symbol_short!("REMAINDER");
const BPS_DENOM: i128 = 10_000;
const DEFAULT_CLAIM_DEADLINE: u64 = 90 * 24 * 60 * 60;
const LIFETIME_THRESHOLD: u32 = 30 * 24 * 60 * 60;
const BUMP_AMOUNT: u32 = 30 * 24 * 60 * 60;

/// Compute the settlement fee for `pot` at `fee_bps` basis points.
///
/// Rounding rule: integer division truncates toward zero, so the fee is
/// `floor(pot * fee_bps / 10_000)`. The fee is therefore never rounded up and
/// never exceeds the exact basis-point share; any fractional remainder stays
/// with the pot and is distributed to winners (or recorded as the tied-winner
/// remainder). This keeps `fee + distributable == pot` exact for every pot,
/// including small pots just below and just above a fee threshold.
fn compute_fee(pot: i128, fee_bps: u32) -> i128 {
    pot * (fee_bps as i128) / BPS_DENOM
}

#[contract]
pub struct EscrowContract;

#[contractimpl]
impl EscrowContract {
    /// Initialise the escrow owner, treasury, fee, and default claim window.
    pub fn initialize(
        env: Env,
        owner: Address,
        treasury: Address,
        fee_bps: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&CONFIG) {
            return Err(Error::AlreadyInitialized);
        }
        if fee_bps > BPS_DENOM as u32 {
            return Err(Error::InvalidFee);
        }
        env.storage().instance().set(
            &CONFIG,
            &Config {
                owner,
                treasury,
                fee_bps,
                claim_deadline: DEFAULT_CLAIM_DEADLINE,
            },
        );
        bump_instance(&env);
        Ok(())
    }

    pub fn set_fee(env: Env, fee_bps: u32) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.owner.require_auth();
        if fee_bps > BPS_DENOM as u32 {
            return Err(Error::InvalidFee);
        }
        config.fee_bps = fee_bps;
        env.storage().instance().set(&CONFIG, &config);
        bump_instance(&env);
        Ok(())
    }

    pub fn set_treasury(env: Env, treasury: Address) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.owner.require_auth();
        config.treasury = treasury;
        env.storage().instance().set(&CONFIG, &config);
        bump_instance(&env);
        Ok(())
    }

    /// Set the claim window for rounds settled after this update.
    pub fn set_claim_deadline(env: Env, seconds: u64) -> Result<(), Error> {
        if seconds == 0 {
            return Err(Error::InvalidAmount);
        }
        let mut config = Self::load_config(&env)?;
        config.owner.require_auth();
        config.claim_deadline = seconds;
        env.storage().instance().set(&CONFIG, &config);
        bump_instance(&env);
        Ok(())
    }

    /// Register a round whose initial pot has already been transferred here.
    pub fn create_round(
        env: Env,
        round_id: u64,
        creator: Address,
        token: Address,
        pot: i128,
    ) -> Result<(), Error> {
        let config = Self::load_config(&env)?;
        config.owner.require_auth();
        if pot < 0 {
            return Err(Error::InvalidAmount);
        }
        if env.storage().persistent().has(&(ROUND, round_id)) {
            return Err(Error::RoundAlreadyExists);
        }

        let mut deposits = Map::new(&env);
        if pot > 0 {
            deposits.set(creator.clone(), pot);
        }
        let round = Round {
            id: round_id,
            creator,
            token: token.clone(),
            pot,
            fee: 0,
            status: RoundStatus::Open,
            winners: Vec::new(&env),
            claimed: Vec::new(&env),
            deposits,
            claim_deadline: 0,
            swept: false,
        };
        env.storage().persistent().set(&(ROUND, round_id), &round);
        bump_round(&env, round_id);
        EscrowRoundCreated {
            round_id,
            token,
            pot,
        }
        .publish(&env);
        Ok(())
    }

    /// Deposit additional tokens while a round is open.
    pub fn deposit(env: Env, caller: Address, round_id: u64, amount: i128) -> Result<(), Error> {
        caller.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut round = Self::load_round(&env, round_id)?;
        if round.status != RoundStatus::Open {
            return Err(Error::InvalidRoundTransition);
        }
        let client = token::Client::new(&env, &round.token);
        client.transfer(&caller, env.current_contract_address(), &amount);
        let existing = round.deposits.get(caller.clone()).unwrap_or(0);
        round.deposits.set(caller.clone(), existing + amount);
        round.pot += amount;
        Self::save_round(&env, &round);
        Deposited {
            round_id,
            player: caller,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Move an open round to Locked. Deposits are rejected after this point.
    pub fn lock_round(env: Env, round_id: u64) -> Result<(), Error> {
        let config = Self::load_config(&env)?;
        config.owner.require_auth();
        let mut round = Self::load_round(&env, round_id)?;
        if round.status != RoundStatus::Open {
            return Err(Error::InvalidRoundTransition);
        }
        round.status = RoundStatus::Locked;
        Self::save_round(&env, &round);
        Locked { round_id }.publish(&env);
        Ok(())
    }

    /// Settle a locked round. An empty winner list refunds everyone and cancels it.
    ///
    /// Fee rounding: the fee is `floor(pot * fee_bps / 10_000)` (integer
    /// truncation toward zero). The fractional part of the basis-point share is
    /// never charged; it stays in the pot and flows to winners or the tied-winner
    /// remainder, so `fee + distributable == pot` holds exactly for every pot,
    /// including small pots adjacent to a fee threshold.
    ///
    /// Remainder handling: the post-fee pot is split evenly among tied winners.
    /// Any indivisible remainder (`(pot - fee) % winners.len()`) is not paid out
    /// to winners; it is recorded under `REMAINDER` for the round and swept to the
    /// treasury on sweep. Conservation: `sum(claims) + fee + remainder == pot`.
    ///
    /// Per-round isolation: all debits and claims are keyed by `round_id`, so
    /// settling one round never touches another round's pot even when both use
    /// the same token.
    pub fn settle_round(env: Env, round_id: u64, winners: Vec<Address>) -> Result<(), Error> {
        let config = Self::load_config(&env)?;
        config.owner.require_auth();
        let mut round = Self::load_round(&env, round_id)?;
        if winners.is_empty() {
            if round.status != RoundStatus::Open && round.status != RoundStatus::Locked {
                return Err(Error::InvalidRoundTransition);
            }
            return Self::cancel_loaded_round(&env, &mut round);
        }
        if round.status != RoundStatus::Locked {
            return Err(Error::InvalidRoundTransition);
        }

        let fee = compute_fee(round.pot, config.fee_bps);
        if fee > 0 {
            token::Client::new(&env, &round.token).transfer(
                &env.current_contract_address(),
                &config.treasury,
                &fee,
            );
        }
        let distributable = round.pot - fee;
        let winner_count = winners.len() as i128;
        let remainder = distributable % winner_count;
        let outstanding = distributable - remainder;
        round.fee = fee;
        round.status = RoundStatus::Settled;
        round.winners = winners.clone();
        round.claim_deadline = env.ledger().timestamp() + config.claim_deadline;
        env.storage()
            .persistent()
            .set(&(OUTSTANDING, round_id), &outstanding);
        bump_outstanding(&env, round_id);
        env.storage()
            .persistent()
            .set(&(REMAINDER, round_id), &remainder);
        bump_outstanding(&env, round_id);
        Self::save_round(&env, &round);
        Settled {
            round_id,
            winners,
            fee,
            claim_deadline: round.claim_deadline,
        }
        .publish(&env);
        Ok(())
    }

    /// Refund one depositor while the round is still open.
    pub fn refund

/* … truncated 8201 chars — edit only what you need near the top … */
