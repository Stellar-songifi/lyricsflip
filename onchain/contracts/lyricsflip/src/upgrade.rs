use crate::*;

pub(crate) fn version() -> u32 {
    VERSION
}

pub(crate) fn schema_version(env: Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::SchemaVersion)
        .unwrap_or(1)
}

pub(crate) fn upgrade(env: Env, caller: Address, new_wasm_hash: BytesN<32>) {
    caller.require_auth();
    LyricsFlip::assert_owner(&env, &caller);
    let old_version = LyricsFlip::version();
    env.deployer()
        .update_current_contract_wasm(new_wasm_hash.clone());
    ContractUpgraded {
        owner: caller,
        new_wasm_hash,
        old_version,
        new_version: old_version,
    }
    .publish(&env);
}

/// Owner-only. Records a pending upgrade. Scheduling again replaces the
/// previous pending upgrade and restarts the delay.
pub(crate) fn schedule_upgrade(env: Env, caller: Address, new_wasm_hash: BytesN<32>) {
    caller.require_auth();
    LyricsFlip::assert_owner(&env, &caller);

    let scheduled_at = env.ledger().timestamp();
    let eligible_at = scheduled_at + UPGRADE_DELAY_SECONDS;
    let pending = PendingUpgrade {
        wasm_hash: new_wasm_hash.clone(),
        scheduled_at,
        eligible_at,
    };
    env.storage()
        .instance()
        .set(&DataKey::PendingUpgrade, &pending);
    bump_instance(&env);

    UpgradeScheduled {
        owner: caller,
        new_wasm_hash,
        scheduled_at,
        eligible_at,
    }
    .publish(&env);
}

/// Owner-only. Discards the pending upgrade.
pub(crate) fn cancel_upgrade(env: Env, caller: Address) {
    caller.require_auth();
    LyricsFlip::assert_owner(&env, &caller);

    let pending = pending_upgrade(env.clone())
        .unwrap_or_else(|| panic_with_error!(&env, Error::UpgradeNotScheduled));
    env.storage().instance().remove(&DataKey::PendingUpgrade);
    bump_instance(&env);

    UpgradeCancelled {
        owner: caller,
        wasm_hash: pending.wasm_hash,
    }
    .publish(&env);
}

/// Owner-only. Installs the scheduled WASM once `eligible_at` has been
/// reached. If the WASM is not available the host panics and the whole call
/// reverts, so the pending upgrade stays in place.
pub(crate) fn execute_upgrade(env: Env, caller: Address) {
    caller.require_auth();
    LyricsFlip::assert_owner(&env, &caller);

    let pending = pending_upgrade(env.clone())
        .unwrap_or_else(|| panic_with_error!(&env, Error::UpgradeNotScheduled));
    if env.ledger().timestamp() < pending.eligible_at {
        panic_with_error!(&env, Error::UpgradeNotEligible);
    }

    let old_version = LyricsFlip::version();
    env.deployer()
        .update_current_contract_wasm(pending.wasm_hash.clone());
    env.storage().instance().remove(&DataKey::PendingUpgrade);
    bump_instance(&env);

    ContractUpgraded {
        owner: caller,
        new_wasm_hash: pending.wasm_hash,
        old_version,
        new_version: old_version,
    }
    .publish(&env);
}

/// Returns the pending upgrade, if one is scheduled.
pub(crate) fn pending_upgrade(env: Env) -> Option<PendingUpgrade> {
    env.storage().instance().get(&DataKey::PendingUpgrade)
}

pub(crate) fn migrate(env: Env, caller: Address) {
    caller.require_auth();
    LyricsFlip::assert_owner(&env, &caller);

    let stored_version = LyricsFlip::schema_version(env.clone());
    if stored_version >= SCHEMA_VERSION {
        return;
    }

    let mut current_version = stored_version;
    while current_version < SCHEMA_VERSION {
        match current_version {
            1 => {
                current_version = 2;
            }
            2 => {
                // LF-158: Migration from v2 to v3 introduces configurable timing parameters
                current_version = 3;
            }
            3 => {
                // LF-156: Move admin flags out of instance storage, and make admins enumerable
                let owner = LyricsFlip::owner(env.clone());
                let is_owner_admin: bool = env
                    .storage()
                    .instance()
                    .get(&DataKey::Admin(owner.clone()))
                    .unwrap_or(false);
                env.storage()
                    .instance()
                    .remove(&DataKey::Admin(owner.clone()));

                if is_owner_admin {
                    set_persistent(&env, &DataKey::Admin(owner.clone()), &true);
                }

                let mut admins = LyricsFlip::read_admins(&env);
                if is_owner_admin {
                    let mut found = false;
                    for i in 0..admins.len() {
                        if admins.get(i).unwrap() == owner {
                            found = true;
                            break;
                        }
                    }
                    if !found {
                        admins.push_back(owner.clone());
                    }
                }
                set_persistent(&env, &DataKey::Admins, &admins);

                current_version = 4;
            }
            _ => break,
        }
    }

    env.storage()
        .instance()
        .set(&DataKey::SchemaVersion, &current_version);
    bump_instance(&env);

    SchemaMigrated {
        caller,
        old_schema_version: stored_version,
        new_schema_version: current_version,
    }
    .publish(&env);
}
