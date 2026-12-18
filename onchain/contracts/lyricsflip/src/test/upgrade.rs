//! Timelocked code upgrades: `schedule_upgrade`, `cancel_upgrade`,
//! `execute_upgrade` and the `pending_upgrade` view.

use super::*;
use crate::UPGRADE_DELAY_SECONDS;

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
