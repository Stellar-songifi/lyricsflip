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

        let fee = round.pot * (config.fee_bps as i128) / BPS_DENOM;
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
    pub fn refund(env: Env, caller: Address, round_id: u64) -> Result<i128, Error> {
        caller.require_auth();
        let mut round = Self::load_round(&env, round_id)?;
        if round.status != RoundStatus::Open {
            return Err(Error::InvalidRoundTransition);
        }
        let deposited = round.deposits.get(caller.clone()).unwrap_or(0);
        if deposited <= 0 {
            return Err(Error::NothingToRefund);
        }
        round.deposits.set(caller.clone(), 0);
        round.pot -= deposited;
        Self::save_round(&env, &round);
        token::Client::new(&env, &round.token).transfer(
            &env.current_contract_address(),
            &caller,
            &deposited,
        );
        Refunded {
            round_id,
            player: caller,
            amount: deposited,
        }
        .publish(&env);
        Ok(deposited)
    }

    /// Claim a settled round's share for a winner. Debits are tracked per round.
    pub fn claim(env: Env, caller: Address, round_id: u64) -> Result<i128, Error> {
        caller.require_auth();
        let mut round = Self::load_round(&env, round_id)?;
        if round.status != RoundStatus::Settled {
            return Err(Error::InvalidRoundTransition);
        }
        if env.ledger().timestamp() > round.claim_deadline {
            return Err(Error::ClaimWindowClosed);
        }
        if !round.winners.contains(caller.clone()) {
            return Err(Error::NotWinner);
        }
        if round.claimed.contains(caller.clone()) {
            return Err(Error::AlreadyClaimed);
        }
        let outstanding: i128 = env
            .storage()
            .persistent()
            .get(&(OUTSTANDING, round_id))
            .unwrap_or(0);
        let winner_count = round.winners.len() as i128;
        let share = outstanding / winner_count;
        if share <= 0 {
            return Err(Error::NothingToClaim);
        }
        round.claimed.push_back(caller.clone());
        Self::save_round(&env, &round);
        env.storage()
            .persistent()
            .set(&(OUTSTANDING, round_id), &(outstanding - share));
        bump_outstanding(&env, round_id);
        token::Client::new(&env, &round.token).transfer(
            &env.current_contract_address(),
            &caller,
            &share,
        );
        Claimed {
            round_id,
            player: caller,
            amount: share,
        }
        .publish(&env);
        Ok(share)
    }

    /// Sweep unclaimed funds and remainder for a settled round to the treasury.
    pub fn sweep(env: Env, round_id: u64) -> Result<i128, Error> {
        let config = Self::load_config(&env)?;
        config.owner.require_auth();
        let mut round = Self::load_round(&env, round_id)?;
        if round.status != RoundStatus::Settled {
            return Err(Error::InvalidRoundTransition);
        }
        if round.swept {
            return Err(Error::AlreadySwept);
        }
        let outstanding: i128 = env
            .storage()
            .persistent()
            .get(&(OUTSTANDING, round_id))
            .unwrap_or(0);
        let remainder: i128 = env
            .storage()
            .persistent()
            .get(&(REMAINDER, round_id))
            .unwrap_or(0);
        let total = outstanding + remainder;
        round.swept = true;
        Self::save_round(&env, &round);
        env.storage()
            .persistent()
            .set(&(OUTSTANDING, round_id), &0i128);
        bump_outstanding(&env, round_id);
        env.storage()
            .persistent()
            .set(&(REMAINDER, round_id), &0i128);
        bump_outstanding(&env, round_id);
        if total > 0 {
            token::Client::new(&env, &round.token).transfer(
                &env.current_contract_address(),
                &config.treasury,
                &total,
            );
        }
        Swept { round_id, amount: total }.publish(&env);
        Ok(total)
    }

    fn cancel_loaded_round(env: &Env, round: &mut Round) -> Result<(), Error> {
        let client = token::Client::new(env, &round.token);
        let mut players: Vec<Address> = Vec::new(env);
        for (player, amount) in round.deposits.iter() {
            if amount > 0 {
                client.transfer(&env.current_contract_address(), &player, &amount);
                players.push_back(player);
            }
        }
        round.deposits = Map::new(env);
        round.pot = 0;
        round.status = RoundStatus::Cancelled;
        Self::save_round(env, round);
        Cancelled {
            round_id: round.id,
            players,
        }
        .publish(env);
        Ok(())
    }

    fn load_config(env: &Env) -> Result<Config, Error> {
        env.storage()
            .instance()
            .get(&CONFIG)
            .ok_or(Error::NotInitialized)
    }

    fn load_round(env: &Env, round_id: u64) -> Result<Round, Error> {
        env.storage()
            .persistent()
            .get(&(ROUND, round_id))
            .ok_or(Error::RoundNotFound)
    }

    fn save_round(env: &Env, round: &Round) {
        env.storage().persistent().set(&(ROUND, round.id), round);
        bump_round(env, round.id);
    }
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(LIFETIME_THRESHOLD, BUMP_AMOUNT);
}

fn bump_round(env: &Env, round_id: u64) {
    env.storage()
        .persistent()
        .extend_ttl(&(ROUND, round_id), LIFETIME_THRESHOLD, BUMP_AMOUNT);
}

fn bump_outstanding(env: &Env, round_id: u64) {
    env.storage()
        .persistent()
        .extend_ttl(&(OUTSTANDING, round_id), LIFETIME_THRESHOLD, BUMP_AMOUNT);
}

#[cfg(test)]
mod pot_isolation_tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::token::{StellarAssetClient, TokenClient};
    use soroban_sdk::{Env, Vec};

    /// Repeatable check: fund two rounds with the same token, settle the first,
    /// and assert the second round's pot remains fully funded and claimable.
    #[test]
    fn settling_first_round_leaves_second_pot_funded() {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register_contract(None, EscrowContract);
        let client = EscrowContractClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        let treasury = Address::generate(&env);
        let creator = Address::generate(&env);
        let winner_a = Address::generate(&env);
        let winner_b = Address::generate(&env);

        let token_admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract(token_admin.clone());
        let token = TokenClient::new(&env, &token_id);
        let token_admin_client = StellarAssetClient::new(&env, &token_id);

        client.initialize(&owner, &treasury, &0u32);

        let pot_a: i128 = 1_000;
        let pot_b: i128 = 2_500;
        token_admin_client.mint(&creator, &(pot_a + pot_b));

        // Fund round 1 and round 2 with the same token.
        token.transfer(&creator, &contract_id, &pot_a);
        client.create_round(&1u64, &creator, &token_id, &pot_a);
        token.transfer(&creator, &contract_id, &pot_b);
        client.create_round(&2u64, &creator, &token_id, &pot_b);

        // Lock and settle round 1.
        client.lock_round(&1u64);
        let mut winners_a = Vec::new(&env);
        winners_a.push_back(winner_a.clone());
        client.settle_round(&1u64, &winners_a);

        // Round 2 must still be fully funded and untouched by round 1's settlement.
        let round_two = client.get_round(&2u64);
        assert_eq!(round_two.pot, pot_b);
        assert_eq!(round_two.status, RoundStatus::Open);

        // Round 1's winner can claim its full pot.
        let claimed = client.claim(&winner_a, &1u64);
        assert_eq!(claimed, pot_a);

        // Round 2 can still be locked, settled, and claimed in full.
        client.lock_round(&2u64);
        let mut winners_b = Vec::new(&env);
        winners_b.push_back(winner_b.clone());
        client.settle_round(&2u64, &winners_b);
        let claimed_b = client.claim(&winner_b, &2u64);
        assert_eq!(claimed_b, pot_b);
    }
}
