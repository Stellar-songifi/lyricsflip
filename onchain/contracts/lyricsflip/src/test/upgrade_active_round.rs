use super::*;
use crate::Round;

// ---------------------------------------------------------------------------
// Upgrade rehearsal during active play
//
// A round with an unanswered active card must keep its stored state when the
// contract code is replaced. The stand-in v2 fixture has no gameplay entry
// points, so this only checks that the stored round and its active card
// survive the upgrade; it cannot finish the round with a score.
// ---------------------------------------------------------------------------

#[test]
fn upgrade_preserves_round_with_unanswered_active_card() {
    let (env, client, owner) = setup();
    seed_cards(&env, &client, &owner, 4);
    client.set_cards_per_round(&owner, &2);
    let round_id = client.create_round(&owner, &Some(Genre::Pop), &Vec::new(&env), &None, &0i128);
    client.start_round(&owner, &round_id);

    // Draw the first card and leave it unanswered: this is the active card.
    next_card_full(&env, &client, &owner, round_id);
    let before = client.get_round(&round_id);
    assert_eq!(before.next_card_index, 1);
    assert!(before.is_started);
    assert!(!before.is_completed);

    // Replace the executable code with the v2 fixture.
    let hash = env
        .deployer()
        .upload_contract_wasm(include_bytes!("../../../../fixtures/upgrade_v2.wasm").as_slice());
    client.upgrade(&owner, &hash);
    assert_eq!(client.version(), 2);

    // The stored round is untouched by the code swap.
    env.as_contract(&client.address, || {
        let stored: Round = env
            .storage()
            .persistent()
            .get(&DataKey::Round(round_id))
            .expect("round must survive the upgrade");
        assert_eq!(stored.round_id, before.round_id);
        assert_eq!(stored.admin, before.admin);
        assert_eq!(stored.next_card_index, before.next_card_index);
        assert_eq!(stored.is_started, before.is_started);
        assert_eq!(stored.is_completed, before.is_completed);
        assert_eq!(stored.is_cancelled, before.is_cancelled);
    });
}
