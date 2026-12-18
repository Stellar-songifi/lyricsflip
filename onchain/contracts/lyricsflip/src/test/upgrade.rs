//! Timelocked code upgrades: `schedule_upgrade`, `cancel_upgrade`,
//! `execute_upgrade` and the `pending_upgrade` view.

use super::*;
use crate::{ContractUpgraded, UpgradeScheduled, UPGRADE_DELAY_SECONDS};

const UPGRADE_WASM: &[u8] = include_bytes!("../../../../fixtures/upgrade_v2.wasm");

fn upload_candidate(env: &Env) -> soroban_sdk::BytesN<32> {
    env.deployer().upload_contract_wasm(UPGRADE_WASM)
}

// ---------------------------------------------------------------------------
// #1200 — scheduling then cancelling an upgrade
// ---------------------------------------------------------------------------

#[test]
fn cancelled_upgrade_is_never_installed() {
    let (env, client, owner) = setup();
    let hash = upload_candidate(&env);

    client.schedule_upgrade(&owner, &hash);
    assert!(client.pending_upgrade().is_some());

    client.cancel_upgrade(&owner);
    assert!(client.pending_upgrade().is_none());

    // Even once the original delay has passed, the cancelled upgrade cannot run.
    env.ledger().set_timestamp(NOW + UPGRADE_DELAY_SECONDS + 1);
    assert_eq!(
        client.try_execute_upgrade(&owner),
        Err(Ok(Error::UpgradeNotScheduled.into()))
    );
    assert_eq!(client.version(), crate::VERSION);
}

#[test]
fn only_owner_can_schedule_cancel_or_execute() {
    let (env, client, owner) = setup();
    let other = Address::generate(&env);
    let hash = upload_candidate(&env);

    assert_eq!(
        client.try_schedule_upgrade(&other, &hash),
        Err(Ok(Error::NotAuthorized.into()))
    );

    client.schedule_upgrade(&owner, &hash);
    assert_eq!(
        client.try_cancel_upgrade(&other),
        Err(Ok(Error::NotAuthorized.into()))
    );
    assert_eq!(
        client.try_execute_upgrade(&other),
        Err(Ok(Error::NotAuthorized.into()))
    );
    assert!(client.pending_upgrade().is_some());
}

#[test]
fn cancel_without_schedule_is_rejected() {
    let (_env, client, owner) = setup();
    assert_eq!(
        client.try_cancel_upgrade(&owner),
        Err(Ok(Error::UpgradeNotScheduled.into()))
    );
}

// ---------------------------------------------------------------------------
// #1201 — operator-visible evidence of the proposed executable
// ---------------------------------------------------------------------------

#[test]
fn scheduled_candidate_hash_is_visible_in_state_and_events() {
    let (env, client, owner) = setup();
    let hash = upload_candidate(&env);

    client.schedule_upgrade(&owner, &hash);

    // The view exposes the same hash the operator reviewed.
    let pending = client.pending_upgrade().expect("upgrade is pending");
    assert_eq!(pending.wasm_hash, hash);
    assert_eq!(pending.eligible_at, pending.scheduled_at + UPGRADE_DELAY_SECONDS);

    // The schedule event carries the hash and both timestamps.
    assert_emitted(
        &env,
        &client.address,
        UpgradeScheduled {
            owner: owner.clone(),
            new_wasm_hash: hash.clone(),
            scheduled_at: pending.scheduled_at,
            eligible_at: pending.eligible_at,
        },
    );
}

#[test]
fn rescheduling_replaces_the_candidate_hash() {
    let (env, client, owner) = setup();
    let first = upload_candidate(&env);
    client.schedule_upgrade(&owner, &first);

    // A second candidate with different bytes gets a different hash.
    let second = env
        .deployer()
        .upload_contract_wasm(&[0u8, 1, 2, 3][..]);
    assert_ne!(first, second);

    client.schedule_upgrade(&owner, &second);
    assert_eq!(client.pending_upgrade().unwrap().wasm_hash, second);
}

// ---------------------------------------------------------------------------
// #1202 — timing boundary at the documented delay
// ---------------------------------------------------------------------------

#[test]
fn execution_is_rejected_before_eligibility_and_allowed_at_it() {
    let (env, client, owner) = setup();
    let hash = upload_candidate(&env);
    client.schedule_upgrade(&owner, &hash);
    let eligible_at = client.pending_upgrade().unwrap().eligible_at;
    assert_eq!(eligible_at, NOW + UPGRADE_DELAY_SECONDS);

    // One second early: rejected, and the candidate stays pending.
    env.ledger().set_timestamp(eligible_at - 1);
    assert_eq!(
        client.try_execute_upgrade(&owner),
        Err(Ok(Error::UpgradeNotEligible.into()))
    );
    assert_eq!(client.pending_upgrade().unwrap().wasm_hash, hash);
    assert_eq!(client.version(), crate::VERSION);

    // Exactly at eligibility: installed.
    env.ledger().set_timestamp(eligible_at);
    client.execute_upgrade(&owner);

    assert_emitted(
        &env,
        &client.address,
        ContractUpgraded {
            owner: owner.clone(),
            new_wasm_hash: hash.clone(),
            old_version: crate::VERSION,
            new_version: crate::VERSION,
        },
    );
    // The fixture WASM reports version 2 and no longer has the pending view,
    // so check the cleared pending entry directly in storage.
    assert_eq!(client.version(), 2);
    env.as_contract(&client.address, || {
        assert!(!env
            .storage()
            .instance()
            .has(&crate::DataKey::PendingUpgrade));
    });
}

// ---------------------------------------------------------------------------
// #1203 — recovering from an invalid (unavailable) upgrade candidate
// ---------------------------------------------------------------------------

#[test]
fn unavailable_candidate_fails_safely_and_a_valid_one_can_replace_it() {
    let (env, client, owner) = setup();

    // A hash that was never uploaded: the executable is unavailable.
    let missing = soroban_sdk::BytesN::from_array(&env, &[9u8; 32]);
    client.schedule_upgrade(&owner, &missing);
    let eligible_at = client.pending_upgrade().unwrap().eligible_at;

    env.ledger().set_timestamp(eligible_at);
    assert!(client.try_execute_upgrade(&owner).is_err());

    // Failed install reverts: code version, storage and the pending entry are unchanged.
    assert_eq!(client.version(), crate::VERSION);
    assert_eq!(client.get_round_count(), 0);
    assert_eq!(client.pending_upgrade().unwrap().wasm_hash, missing);

    // The owner schedules a valid candidate; its delay restarts from now.
    let valid = upload_candidate(&env);
    client.schedule_upgrade(&owner, &valid);
    let new_eligible_at = client.pending_upgrade().unwrap().eligible_at;
    assert_eq!(new_eligible_at, eligible_at + UPGRADE_DELAY_SECONDS);

    env.ledger().set_timestamp(new_eligible_at);
    client.execute_upgrade(&owner);
    assert_eq!(client.version(), 2);
}
