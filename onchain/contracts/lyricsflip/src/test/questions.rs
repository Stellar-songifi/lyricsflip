use super::*;

#[test]
fn build_question_card_title_kind_has_four_unique_options_with_correct_title() {
    let (env, client, owner) = setup();
    seed_diverse_cards(&env, &client, &owner);
    client.set_cards_per_round(&owner, &5);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Title);

    assert_eq!(q.kind, QuestionKind::Title);
    assert_four_unique_options_with_correct(&env, &q, &card.title);
}

#[test]
fn build_question_card_artist_kind_has_four_unique_options_with_correct_artist() {
    let (env, client, owner) = setup();
    seed_diverse_cards(&env, &client, &owner);
    client.set_cards_per_round(&owner, &5);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Artist);

    assert_eq!(q.kind, QuestionKind::Artist);
    assert_four_unique_options_with_correct(&env, &q, &card.artist);
}

#[test]
fn build_question_card_year_kind_has_four_unique_options_with_correct_year() {
    let (env, client, owner) = setup();
    seed_diverse_cards(&env, &client, &owner);
    client.set_cards_per_round(&owner, &5);

    let card = client.get_card(&1);
    // Correct year as string.
    let correct_year_str = {
        let y = card.year;
        let mut tmp = [0u8; 20];
        let mut len = 0usize;
        let mut m = y;
        while m > 0 {
            tmp[len] = b'0' + (m % 10) as u8;
            m /= 10;
            len += 1;
        }
        let mut buf = [0u8; 20];
        for i in 0..len {
            buf[i] = tmp[len - 1 - i];
        }
        String::from_str(&env, core::str::from_utf8(&buf[..len]).unwrap_or("0"))
    };

    let q = client.build_question_card(&card, &QuestionKind::Year);

    assert_eq!(q.kind, QuestionKind::Year);
    assert_four_unique_options_with_correct(&env, &q, &correct_year_str);
}

#[test]
fn build_question_card_year_distractors_are_close_to_correct_year() {
    let (env, client, owner) = setup();
    seed_diverse_cards(&env, &client, &owner);
    client.set_cards_per_round(&owner, &5);

    let card = client.get_card(&1); // year = 2018
    let q = client.build_question_card(&card, &QuestionKind::Year);

    // All four options should be within ±5 years of the correct year.
    let options = [
        q.option_one.clone(),
        q.option_two.clone(),
        q.option_three.clone(),
        q.option_four.clone(),
    ];
    for opt in options.iter() {
        // Parse the year string without std (the contract stores years as
        // plain decimal `String`s via `u64_to_string`).
        let parsed = parse_year_u64(opt) as i64;
        let diff = (parsed - card.year as i64).abs();
        assert!(
            diff <= 5,
            "distractor year {parsed} is more than 5 away from {}",
            card.year
        );
    }
}

// ---------------------------------------------------------------------------
// build_question_card — LF-010 small card sets
// ---------------------------------------------------------------------------

/// 4 distinct cards: a question card must still have 4 unique options —
/// including the correct one — without panicking with `AmountExceedsLimit`.
#[test]
fn build_question_card_with_four_distinct_cards_has_four_unique_options() {
    let (env, client, owner) = setup();
    seed_cards(&env, &client, &owner, 4);
    client.set_cards_per_round(&owner, &4);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Title);

    assert_eq!(q.kind, QuestionKind::Title);
    assert_four_unique_options_with_correct(&env, &q, &card.title);
}

/// 3 cards: fewer than 4 distinct titles exist, so the call must fail with
/// `NotEnoughDistinctCards` instead of looping until the CPU budget is burned
/// (or panicking with `AmountExceedsLimit`, which 3 < 10 used to trigger).
#[test]
fn build_question_card_with_three_cards_fails_with_not_enough_distinct_cards() {
    let (env, client, owner) = setup();
    seed_cards(&env, &client, &owner, 3);
    client.set_cards_per_round(&owner, &3);

    let card = client.get_card(&1);
    let result = client.try_build_question_card(&card, &QuestionKind::Title);

    let inner = result.unwrap_err();
    let code: u32 = match inner {
        Ok(e) => {
            assert!(
                e.is_type(xdr::ScErrorType::Contract),
                "expected a contract error, got {:?}",
                e
            );
            e.get_code()
        }
        Err(soroban_sdk::InvokeError::Contract(c)) => c,
        Err(other) => panic!("expected NotEnoughDistinctCards, got {:?}", other),
    };
    assert_eq!(code, Error::NotEnoughDistinctCards as u32);
}

/// 15 cards: the call must succeed (catalogue larger than the old fixed
/// sample of 10) and produce 4 unique options.
#[test]
fn build_question_card_with_fifteen_cards_succeeds() {
    let (env, client, owner) = setup();
    seed_cards(&env, &client, &owner, 15);
    client.set_cards_per_round(&owner, &15);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Title);

    assert_eq!(q.kind, QuestionKind::Title);
    assert_four_unique_options_with_correct(&env, &q, &card.title);
}

#[test]
fn lf160_current_year_card_options_are_within_bounds() {
    let (env, client, owner) = setup();
    let current_year = 1970 + env.ledger().timestamp() / 31_556_952;
    client.add_card(
        &owner,
        &sample_card(&env, Genre::Pop, "A", "T", current_year),
    );
    client.add_card(
        &owner,
        &sample_card(&env, Genre::Pop, "B", "T2", current_year - 1),
    );
    client.add_card(
        &owner,
        &sample_card(&env, Genre::Pop, "C", "T3", current_year - 2),
    );
    client.add_card(
        &owner,
        &sample_card(&env, Genre::Pop, "D", "T4", current_year - 3),
    );

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Year);
    for year in parse_all_year_options(&q).iter() {
        assert!(
            *year >= 1900 && *year <= current_year,
            "option {year} outside [1900, {current_year}]"
        );
    }
}

#[test]
fn lf160_min_year_card_options_are_within_bounds() {
    let (env, client, owner) = setup();
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "A", "T", 1900));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "B", "T2", 1901));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "C", "T3", 1902));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "D", "T4", 1903));

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Year);
    for year in parse_all_year_options(&q).iter() {
        assert!(*year >= 1900, "option {year} is below MIN_CARD_YEAR");
    }
}

#[test]
fn lf160_edge_year_card_still_has_four_unique_options() {
    let (env, client, owner) = setup();
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "A", "T", 1900));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "B", "T2", 1950));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "C", "T3", 2000));
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "D", "T4", 2010));

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Year);
    let opts = [
        q.option_one.clone(),
        q.option_two.clone(),
        q.option_three.clone(),
        q.option_four.clone(),
    ];
    for i in 0..4 {
        for j in (i + 1)..4 {
            assert_ne!(opts[i], opts[j], "duplicate option at {i},{j}");
        }
    }
}

// ---------------------------------------------------------------------------
// D056 – sparse distractor pools
// ---------------------------------------------------------------------------

/// Case-folded bytes of a `soroban_sdk::String`, the comparison the contract
/// uses to decide whether two options are really two different answers.
fn folded(value: &String) -> std::vec::Vec<u8> {
    value.to_bytes().iter().map(|b| b.to_ascii_lowercase()).collect()
}

/// Two cards that share the correct title: no pool of this catalogue can supply
/// three distinct distractors, so the documented insufficient-pool result comes
/// back. The default (mainnet) budget is reset before the call, so returning at
/// all proves generation stopped inside it instead of reseeding forever.
#[test]
fn d056_sparse_pool_returns_the_documented_insufficient_pool_result() {
    let (env, client, owner) = setup();
    client.add_card(&owner, &sample_card(&env, Genre::Pop, "Solo", "Same Title", 2000));
    let target = client.add_card(
        &owner,
        &sample_card(&env, Genre::Pop, "Duet", "Same Title", 2001),
    );
    let card = client.get_card(&target);
    client.set_cards_per_round(&owner, &1);

    env.cost_estimate().budget().reset_default();
    assert_eq!(
        client.try_build_question_card(&card, &QuestionKind::Title),
        Err(Ok(Error::NotEnoughDistinctCards.into()))
    );
    assert_eq!(
        client.try_build_question_card(&card, &QuestionKind::Artist),
        Err(Ok(Error::NotEnoughDistinctCards.into()))
    );
}

/// Six same-genre cards that all carry the correct title are a sparse sample,
/// not a sparse catalogue: the pool widens to the rest of the cards, so the
/// question is still answerable with four different options.
#[test]
fn d056_sparse_genre_sample_widens_before_claiming_a_shortfall() {
    let (env, client, owner) = setup();
    for i in 0..6u64 {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                &std::format!("Pop Artist {i}"),
                "Same Title",
                2000 + i,
            ),
        );
    }
    for i in 0..4u64 {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Rock,
                &std::format!("Rock Artist {i}"),
                &std::format!("Rock Title {i}"),
                2010 + i,
            ),
        );
    }
    client.set_cards_per_round(&owner, &1);

    let card = client.get_card(&1);
    assert_eq!(card.title, String::from_str(&env, "Same Title"));
    let q = client.build_question_card(&card, &QuestionKind::Title);
    assert_four_unique_options_with_correct(&env, &q, &card.title);
}

/// Options that differ from each other only in letter case are one answer
/// printed twice, so they never all reach the question.
#[test]
fn d056_case_variant_distractors_are_not_counted_as_distinct() {
    let (env, client, owner) = setup();
    let titles = [
        "Umbrella",
        "UMBRELLA",
        "Rolling in the Deep",
        "ROLLING IN THE DEEP",
        "Shape of You",
        "Crazy in Love",
    ];
    for (i, title) in titles.iter().enumerate() {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                &std::format!("Case Artist {i}"),
                title,
                2000 + i as u64,
            ),
        );
    }
    client.set_cards_per_round(&owner, &1);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Title);
    let opts = [
        q.option_one.clone(),
        q.option_two.clone(),
        q.option_three.clone(),
        q.option_four.clone(),
    ];
    assert_four_unique_options_with_correct(&env, &q, &card.title);
    for i in 0..4 {
        for j in (i + 1)..4 {
            assert_ne!(
                folded(&opts[i]),
                folded(&opts[j]),
                "options {i} and {j} are the same answer in another case"
            );
        }
    }
}
