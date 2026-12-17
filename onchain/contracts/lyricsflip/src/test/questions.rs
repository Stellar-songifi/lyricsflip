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

/// Canonical form of a `soroban_sdk::String`: whitespace collapsed/trimmed,
/// ASCII case-folded, and composed (NFC) so that display-equivalent labels
/// compare equal. This mirrors the contract's canonicalization.
fn folded(value: &String) -> std::vec::Vec<u8> {
    let raw = value.to_bytes();
    let mut collapsed: std::vec::Vec<u8> = std::vec::Vec::new();
    let mut pending_space = false;
    for b in raw.iter() {
        let b = *b;
        if b == b' ' || b == b'\t' || b == b'\n' || b == b'\r' {
            if !collapsed.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            collapsed.push(b' ');
            pending_space = false;
        }
        collapsed.push(b.to_ascii_lowercase());
    }
    // Compose common decomposed accent sequences (base + combining mark).
    let mut out: std::vec::Vec<u8> = std::vec::Vec::new();
    let mut i = 0usize;
    while i < collapsed.len() {
        if i + 1 < collapsed.len() && collapsed[i + 1] == 0xCC {
            if i + 2 < collapsed.len() {
                let composed: Option<&[u8]> = match (collapsed[i], collapsed[i + 2]) {
                    (b'e', 0x81) => Some("é".as_bytes()),
                    (b'a', 0x81) => Some("á".as_bytes()),
                    (b'i', 0x81) => Some("í".as_bytes()),
                    (b'o', 0x81) => Some("ó".as_bytes()),
                    (b'u', 0x81) => Some("ú".as_bytes()),
                    (b'n', 0x83) => Some("ñ".as_bytes()),
                    _ => None,
                };
                if let Some(bytes) = composed {
                    out.extend_from_slice(bytes);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(collapsed[i]);
        i += 1;
    }
    out
}

/// Returns the option at `index` (0..=3) of a question.
fn option_at(q: &Question, index: u32) -> String {
    match index {
        0 => q.option_one.clone(),
        1 => q.option_two.clone(),
        2 => q.option_three.clone(),
        3 => q.option_four.clone(),
        _ => panic!("option index {index} out of range"),
    }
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

// ---------------------------------------------------------------------------
// D057 – deduplicate equivalent answer labels
// ---------------------------------------------------------------------------

/// Distractors that differ only in case or whitespace must not be offered as
/// separate choices: every offered label is distinguishable.
#[test]
fn d057_case_and_whitespace_variant_distractors_are_deduplicated() {
    let (env, client, owner) = setup();
    let titles = [
        "Umbrella",
        "  umbrella  ",
        "UMBRELLA",
        "Rolling in the Deep",
        "rolling   in the   deep",
        "Shape of You",
        "Crazy in Love",
    ];
    for (i, title) in titles.iter().enumerate() {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                &std::format!("D057 Artist {i}"),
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
                "options {i} and {j} are display-equivalent labels"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// D058 – verify shuffled answer alignment
// ---------------------------------------------------------------------------

/// Across varied ledger environments, the stored correct index must always
/// resolve to the intended label on the underlying card.
#[test]
fn d058_correct_index_aligns_with_card_across_ledger_environments() {
    let (env, client, owner) = setup();
    seed_diverse_cards(&env, &client, &owner);
    client.set_cards_per_round(&owner, &5);

    let card = client.get_card(&1);
    let environments: [(u32, u64); 4] = [
        (0, 0),
        (1, 1_000_000),
        (42, 1_700_000_000),
        (9_999, 2_000_000_000),
    ];

    for (seq, ts) in environments.iter() {
        env.ledger().set_sequence_number(*seq);
        env.ledger().set_timestamp(*ts);

        let q = client.build_question_card(&card, &QuestionKind::Title);
        assert_eq!(q.kind, QuestionKind::Title);
        assert_four_unique_options_with_correct(&env, &q, &card.title);
        let chosen = option_at(&q, q.correct_index);
        assert_eq!(
            folded(&chosen),
            folded(&card.title),
            "correct index {} does not point at the card title in env ({seq}, {ts})",
            q.correct_index
        );

        let qa = client.build_question_card(&card, &QuestionKind::Artist);
        let chosen_artist = option_at(&qa, qa.correct_index);
        assert_eq!(
            folded(&chosen_artist),
            folded(&card.artist),
            "correct index {} does not point at the card artist in env ({seq}, {ts})",
            qa.correct_index
        );
    }
}

// ---------------------------------------------------------------------------
// D059 – support artists shared across songs
// ---------------------------------------------------------------------------

/// Several tracks by the same artist must not let that artist occupy more than
/// one choice in an artist question.
#[test]
fn d059_shared_artist_occupies_at_most_one_choice() {
    let (env, client, owner) = setup();
    // Three tracks by the same artist plus a few other artists.
    for i in 0..3u64 {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                "Shared Artist",
                &std::format!("Shared Song {i}"),
                2000 + i,
            ),
        );
    }
    for i in 0..4u64 {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                &std::format!("Other Artist {i}"),
                &std::format!("Other Song {i}"),
                2010 + i,
            ),
        );
    }
    client.set_cards_per_round(&owner, &1);

    let card = client.get_card(&1);
    let q = client.build_question_card(&card, &QuestionKind::Artist);
    assert_eq!(q.kind, QuestionKind::Artist);
    assert_four_unique_options_with_correct(&env, &q, &card.artist);

    let opts = [
        q.option_one.clone(),
        q.option_two.clone(),
        q.option_three.clone(),
        q.option_four.clone(),
    ];
    let shared = folded(&card.artist);
    let occurrences = opts.iter().filter(|o| folded(o) == shared).count();
    assert_eq!(
        occurrences, 1,
        "shared artist appears {occurrences} times among the choices"
    );
}

// ---------------------------------------------------------------------------
// D060 – handle Unicode song labels
// ---------------------------------------------------------------------------

/// Composed and decomposed versions of an accented title are the same visible
/// title and must not become two competing answers.
#[test]
fn d060_composed_and_decomposed_titles_are_not_competing_answers() {
    let (env, client, owner) = setup();
    // "Café" composed (U+00E9) and decomposed (e + U+0301).
    let composed = "Caf\u{00E9}";
    let decomposed = "Cafe\u{0301}";
    let titles = [
        composed,
        decomposed,
        "Caf\u{00E9} Deluxe",
        "Cafe\u{0301} Deluxe",
        "Sunrise",
        "Moonlight",
    ];
    for (i, title) in titles.iter().enumerate() {
        client.add_card(
            &owner,
            &sample_card(
                &env,
                Genre::Pop,
                &std::format!("D060 Artist {i}"),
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
                "options {i} and {j} are the same visible title"
            );
        }
    }
}
