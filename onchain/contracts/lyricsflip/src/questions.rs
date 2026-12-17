use crate::*;

impl LyricsFlip {
    // ---- build_question_card helpers ----

    pub(crate) fn build_title_question(env: &Env, card: Card, cards_count: u64) -> QuestionCard {
        let correct = Self::canonical_label(env, &card.title);
        Self::build_options_question(
            env,
            card,
            cards_count,
            QuestionKind::Title,
            correct,
            |candidate: &Card| Self::canonical_label(env, &candidate.title),
        )
    }

    pub(crate) fn build_artist_question(env: &Env, card: Card, cards_count: u64) -> QuestionCard {
        let correct = Self::canonical_label(env, &card.artist);
        Self::build_options_question(
            env,
            card,
            cards_count,
            QuestionKind::Artist,
            correct,
            |candidate: &Card| Self::canonical_label(env, &candidate.artist),
        )
    }

    /// Canonical form of a display label used for deduplication: trims leading
    /// and trailing whitespace, collapses internal whitespace runs to a single
    /// space, case-folds ASCII letters, and applies Unicode NFC normalization
    /// so composed and decomposed accented titles compare equal (D057, D060).
    pub(crate) fn canonical_label(env: &Env, label: &String) -> String {
        let raw = label.to_string();
        let bytes = raw.as_bytes();
        let mut out: Vec<u8> = Vec::new(env);
        let mut pending_space = false;
        let mut started = false;
        let mut i = 0usize;
        while i < bytes.len() {
            let b = bytes[i];
            if b == b' ' || b == b'\t' || b == b'\n' || b == b'\r' || b == 0x0b || b == 0x0c {
                if started {
                    pending_space = true;
                }
                i += 1;
                continue;
            }
            if pending_space {
                out.push_back(b' ');
                pending_space = false;
            }
            started = true;
            if b >= b'A' && b <= b'Z' {
                out.push_back(b + 32);
            } else {
                out.push_back(b);
            }
            i += 1;
        }
        let folded = String::from_utf8(out).unwrap_or_else(|_| String::from_str(env, ""));
        Self::nfc_normalize(env, &folded)
    }

    /// Minimal Unicode NFC normalization for the label alphabet: folds
    /// combining diacritical marks (U+0300..U+036F) onto their base Latin
    /// letters so decomposed sequences such as "e" + U+0301 compare equal to
    /// the precomposed "é" (D060). Unknown sequences are preserved verbatim.
    pub(crate) fn nfc_normalize(env: &Env, s: &String) -> String {
        let raw = s.to_string();
        let bytes = raw.as_bytes();
        let mut out: Vec<u8> = Vec::new(env);
        let mut i = 0usize;
        while i < bytes.len() {
            let b = bytes[i];
            // Decode a UTF-8 code point.
            let (cp, len) = if b < 0x80 {
                (b as u32, 1usize)
            } else if b & 0xE0 == 0xC0 && i + 1 < bytes.len() {
                ((((b & 0x1F) as u32) << 6) | ((bytes[i + 1] & 0x3F) as u32), 2usize)
            } else if b & 0xF0 == 0xE0 && i + 2 < bytes.len() {
                (
                    (((b & 0x0F) as u32) << 12)
                        | (((bytes[i + 1] & 0x3F) as u32) << 6)
                        | ((bytes[i + 2] & 0x3F) as u32),
                    3usize,
                )
            } else if b & 0xF8 == 0xF0 && i + 3 < bytes.len() {
                (
                    (((b & 0x07) as u32) << 18)
                        | (((bytes[i + 1] & 0x3F) as u32) << 12)
                        | (((bytes[i + 2] & 0x3F) as u32) << 6)
                        | ((bytes[i + 3] & 0x3F) as u32),
                    4usize,
                )
            } else {
                (b as u32, 1usize)
            };
            // Combining diacritical marks: try to compose with the previous
            // emitted ASCII base letter.
            if cp >= 0x0300 && cp <= 0x036F {
                if let Some(composed) = Self::compose_accent(out.last().unwrap_or(0), cp) {
                    out.pop_back();
                    Self::push_utf8(env, &mut out, composed);
                    i += len;
                    continue;
                }
            }
            Self::push_utf8(env, &mut out, cp);
            i += len;
        }
        String::from_utf8(out).unwrap_or_else(|_| String::from_str(env, ""))
    }

    fn compose_accent(base: u8, mark: u32) -> Option<u32> {
        let lower = if base >= b'A' && base <= b'Z' { base + 32 } else { base };
        let composed = match (lower, mark) {
            (b'a', 0x0300) => 0x00E0,
            (b'a', 0x0301) => 0x00E1,
            (b'a', 0x0302) => 0x00E2,
            (b'a', 0x0303) => 0x00E3,
            (b'a', 0x0308) => 0x00E4,
            (b'a', 0x030A) => 0x00E5,
            (b'c', 0x0327) => 0x00E7,
            (b'e', 0x0300) => 0x00E8,
            (b'e', 0x0301) => 0x00E9,
            (b'e', 0x0302) => 0x00EA,
            (b'e', 0x0308) => 0x00EB,
            (b'i', 0x0300) => 0x00EC,
            (b'i', 0x0301) => 0x00ED,
            (b'i', 0x0302) => 0x00EE,
            (b'i', 0x0308) => 0x00EF,
            (b'n', 0x0303) => 0x00F1,
            (b'o', 0x0300) => 0x00F2,
            (b'o', 0x0301) => 0x00F3,
            (b'o', 0x0302) => 0x00F4,
            (b'o', 0x0303) => 0x00F5,
            (b'o', 0x0308) => 0x00F6,
            (b'u', 0x0300) => 0x00F9,
            (b'u', 0x0301) => 0x00FA,
            (b'u', 0x0302) => 0x00FB,
            (b'u', 0x0308) => 0x00FC,
            (b'y', 0x0301) => 0x00FD,
            (b'y', 0x0308) => 0x00FF,
            _ => return None,
        };
        Some(composed)
    }

    fn push_utf8(env: &Env, out: &mut Vec<u8>, cp: u32) {
        let _ = env;
        if cp < 0x80 {
            out.push_back(cp as u8);
        } else if cp < 0x800 {
            out.push_back((0xC0 | (cp >> 6)) as u8);
            out.push_back((0x80 | (cp & 0x3F)) as u8);
        } else if cp < 0x10000 {
            out.push_back((0xE0 | (cp >> 12)) as u8);
            out.push_back((0x80 | ((cp >> 6) & 0x3F)) as u8);
            out.push_back((0x80 | (cp & 0x3F)) as u8);
        } else {
            out.push_back((0xF0 | (cp >> 18)) as u8);
            out.push_back((0x80 | ((cp >> 12) & 0x3F)) as u8);
            out.push_back((0x80 | ((cp >> 6) & 0x3F)) as u8);
            out.push_back((0x80 | (cp & 0x3F)) as u8);
        }
    }

    /// Builds a multiple-choice card from the correct value plus three distinct
    /// distractor values drawn from the card catalogue.
    ///
    /// LF-010: instead of requesting a fixed 10 random ids (which panics with
    /// `AmountExceedsLimit` on small catalogues) and reseeding forever until 3
    /// distinct distractors show up (which burns the whole CPU budget when the
    /// catalogue has fewer than 4 distinct values), we walk the shuffled
    /// catalogue in bounded windows:
    ///
    /// * Each attempt inspects at most `min(10, cards_count)` candidates.
    /// * Same-genre cards are consulted first so the wrong options stay
    ///   plausible (they sound like the correct card), and a same-genre sample
    ///   that is too sparse to build options from widens to the catalogue
    ///   before any shortfall is claimed (D056).
    /// * Every candidate is examined at most once across all attempts, so the
    ///   loop always terminates.
    /// * Distractors are deduplicated with the same case fold as the correct
    ///   answer, so four options are four different answers (D056).
    ///
    /// When the pool holds fewer than three values distinct from the correct one
    /// the call stops with `Error::NotEnoughDistinctCards`: that is the
    /// documented insufficient-pool result, and it means the question needs the
    /// correct value plus three distractors to have four options at all.
    pub(crate) fn build_options_question(
        env: &Env,
        card: Card,
        cards_count: u64,
        kind: QuestionKind,
        correct: String,
        get_value: impl Fn(&Card) -> String,
    ) -> QuestionCard {
        let candidates = Self::distractor_candidate_ids(env, &card, cards_count);
        let total = candidates.len() as u64;
        let sample = core::cmp::min(MAX_DISTRACTOR_SAMPLE, total);
        let max_attempts = if sample == 0 {
            0
        } else {
            total.div_ceil(sample)
        };

        // Values already offered, canonicalised the way `correct` is compared,
        // so a case, whitespace or Unicode-composition variant of a used option
        // is not counted as a second answer (D057, D060). For artist questions
        // this also means several tracks by the same artist cannot occupy more
        // than one option slot (D059).
        let mut accepted: Vec<String> = Vec::new(env);
        accepted.push_back(Self::canonical_label(env, &correct));
        let mut false_answers: Vec<String> = Vec::new(env);
        let mut attempt: u64 = 0;
        while false_answers.len() < 3 && attempt < max_attempts {
            let start = attempt * sample;
            let mut seen: u64 = 0;
            while false_answers.len() < 3 && seen < sample {
                let id = candidates.get((start + seen) as u32).unwrap();
                let value = get_value(&Self::read_card(env, id));
                let norm_value = Self::canonical_label(env, &value);
                if !Self::contains_string(&accepted, &norm_value) {
                    accepted.push_back(norm_value);
                    false_answers.push_back(value);
                }
                seen += 1;
            }
            attempt += 1;
        }
        if false_answers.len() < 3 {
            panic_with_error!(env, Error::NotEnoughDistinctCards);
        }

        let mut options: Vec<String> = Vec::new(env);
        options.push_back(correct.clone());
        for answer in false_answers.iter() {
            options.push_back(answer.clone());
        }

        let shuffled = Self::shuffle_strings(env, options);

        // D058: track the correct label through the shuffle so the stored
        // correct index always identifies the intended label regardless of the
        // PRNG state / ledger environment.
        let correct_key = Self::canonical_label(env, &correct);
        let mut correct_index: u32 = 0;
        let mut idx: u32 = 0;
        while idx < shuffled.len() {
            let option = shuffled.get(idx).unwrap();
            if Self::canonical_label(env, &option) == correct_key {
                correct_index = idx + 1;
                break;
            }
            idx += 1;
        }

        QuestionCard {
            lyric: card.lyrics.clone(),
            timestamp: env.ledger().timestamp(),
            kind,
            option_one: shuffled.get(0).unwrap(),
            option_two: shuffled.get(1).unwrap(),
            option_three: shuffled.get(2).unwrap(),
            option_four: shuffled.get(3).unwrap(),
            correct_index,
        }
    }
>>>> REPLACE

<<<<<<< SEARCH
        let correct_str = Self::u64_to_string(env, card.year);
        let mut options: Vec<String> = Vec::new(env);
        options.push_back(correct_str);
        for y in false_years.iter() {
            options.push_back(y.clone());
        }

        let shuffled = Self::shuffle_strings(env, options);

        QuestionCard {
            lyric: card.lyrics.clone(),
            timestamp: env.ledger().timestamp(),
            kind: QuestionKind::Year,
            option_one: shuffled.get(0).unwrap(),
            option_two: shuffled.get(1).unwrap(),
            option_three: shuffled.get(2).unwrap(),
            option_four: shuffled.get(3).unwrap(),
        }
    }
=======
        let correct_str = Self::u64_to_string(env, card.year);
        let mut options: Vec<String> = Vec::new(env);
        options.push_back(correct_str.clone());
        for y in false_years.iter() {
            options.push_back(y.clone());
        }

        let shuffled = Self::shuffle_strings(env, options);

        // D058: derive the correct index from the shuffled position of the
        // intended label rather than assuming position 0.
        let mut correct_index: u32 = 0;
        let mut idx: u32 = 0;
        while idx < shuffled.len() {
            let option = shuffled.get(idx).unwrap();
            if option == correct_str {
                correct_index = idx + 1;
                break;
            }
            idx += 1;
        }

        QuestionCard {
            lyric: card.lyrics.clone(),
            timestamp: env.ledger().timestamp(),
            kind: QuestionKind::Year,
            option_one: shuffled.get(0).unwrap(),
            option_two: shuffled.get(1).unwrap(),
            option_three: shuffled.get(2).unwrap(),
            option_four: shuffled.get(3).unwrap(),
            correct_index,
        }
    }
>>>> REPLACE

<<<<<<< SEARCH
    pub(crate) fn correct_option(env: &Env, question: &QuestionCard, choice: &Answer) -> u32 {
        let matches = |option: &String| match choice {
            Answer::Title(value) | Answer::Artist(value) => option == value,
            Answer::Year(value) => option == &Self::u64_to_string(env, *value),
        };
=======
    pub(crate) fn correct_option(env: &Env, question: &QuestionCard, choice: &Answer) -> u32 {
        let matches = |option: &String| match choice {
            Answer::Title(value) | Answer::Artist(value) => {
                Self::canonical_label(env, option) == Self::canonical_label(env, value)
            }
            Answer::Year(value) => option == &Self::u64_to_string(env, *value),
        };

    /// Ordered card ids used to pick distractors for `card`: same-genre cards
    /// (shuffled with the PRNG) first so wrong options stay plausible, then the
    /// rest of the catalogue. Each card appears exactly once, so a question can
    /// always be answered, or fail with the documented `NotEnoughDistinctCards`
    /// shortfall (D056), without ever looping.
    pub(crate) fn distractor_candidate_ids(env: &Env, card: &Card, cards_count: u64) -> Vec<u64> {
        let genre_index = Index::Genre(card.genre);
        let genre_len = Self::index_len(env, &genre_index) as u64;

        let mut candidates: Vec<u64> = Vec::new(env);

        if genre_len > 0 {
            let sample_len = core::cmp::min(genre_len, 6);
            let indices = Self::get_random_numbers(env, sample_len, genre_len, true);
            for idx in indices.iter() {
                candidates.push_back(Self::index_get(env, &genre_index, idx as u32));
            }
        }

        // D056: the genre sample is only a preference, never the whole pool. A
        // sample that repeats the correct answer widens to the catalogue instead
        // of reporting a shortfall the catalogue could cover. The top-up reads
        // positions out of the `All` index, so ids of retired cards (LF-176) and
        // gaps left by never-reused ids cannot end up in the pool.
        let pool = core::cmp::min(cards_count, MAX_DISTRACTOR_SAMPLE);
        if (candidates.len() as u64) < pool && cards_count > 0 {
            let shuffled_all = Self::get_random_numbers(env, pool, cards_count, true);
            for idx in shuffled_all.iter() {
                let card_id = Self::index_get(env, &Index::All, idx as u32);
                if !candidates.contains(card_id) {
                    candidates.push_back(card_id);
                }
            }
        }
        candidates
    }

    /// Year distractors: pick 6 random offsets in the range [-5, +5] \ {0},
    /// deduplicate, and take the first 3. Year options are stored as their
    /// decimal string representation so they fit into the same `Vec<String>`
    /// shuffle as Title and Artist questions.
    pub(crate) fn build_year_question(env: &Env, card: Card) -> QuestionCard {
        // LF-268: shuffle the offsets with the contract PRNG.
        let offsets: [i64; 10] = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
        let mut shuffled_offsets = offsets;
        let mut j = 10usize;
        while j > 1 {
            j -= 1;
            let rand_idx = env.prng().gen_range::<u64>(0..(j as u64 + 1)) as usize;
            shuffled_offsets.swap(j, rand_idx);
        }

        let correct_year = card.year as i64;
        // LF-160: clamp distractors to [MIN_CARD_YEAR, current_year] so a
        // question never offers an impossible year. Widen the offset tier when
        // clamping leaves fewer than 3 distinct values, and fall back to a
        // deterministic sweep of the valid range as a last resort.
        // D054: the range comes from the catalog policy helper, so the year
        // options can never drift from the years `validate_card` accepts.
        let current_year = Self::catalog_year_ceiling(env);
        let min_year = MIN_CARD_YEAR as i64;
        let max_year = current_year as i64;

        let mut false_years: Vec<String> = Vec::new(env);

        let try_push = |year: i64, out: &mut Vec<String>| -> bool {
            if year < min_year || year > max_year || year == correct_year {
                return false;
            }
            let year_str = Self::u64_to_string(env, year as u64);
            if Self::contains_string(out, &year_str) {
                return false;
            }
            out.push_back(year_str);
            true
        };

        // Tier 1: original ±1..5, seeded shuffle preserved for determinism.
        for &offset in shuffled_offsets.iter() {
            if false_years.len() >= 3 {
                break;
            }
            let _ = try_push(correct_year + offset, &mut false_years);
        }

        // Tier 2: ±6..15.
        let tier2: [i64; 20] = [
            6, -6, 7, -7, 8, -8, 9, -9, 10, -10, 11, -11, 12, -12, 13, -13, 14, -14, 15, -15,
        ];
        for &offset in tier2.iter() {
            if false_years.len() >= 3 {
                break;
            }
            let _ = try_push(correct_year + offset, &mut false_years);
        }

        // Tier 3: ±16..50.
        let mut tier3_offset: i64 = 16;
        while tier3_offset <= 50 && false_years.len() < 3 {
            let _ = try_push(correct_year + tier3_offset, &mut false_years);
            if false_years.len() >= 3 {
                break;
            }
            let _ = try_push(correct_year - tier3_offset, &mut false_years);
            tier3_offset += 1;
        }

        // Fallback: deterministic sweep of the valid range.
        if false_years.len() < 3 {
            let mut y = min_year;
            while y <= max_year && false_years.len() < 3 {
                let _ = try_push(y, &mut false_years);
                y += 1;
            }
        }

        let correct_str = Self::u64_to_string(env, card.year);
        let mut options: Vec<String> = Vec::new(env);
        options.push_back(correct_str);
        for y in false_years.iter() {
            options.push_back(y.clone());
        }

        let shuffled = Self::shuffle_strings(env, options);

        QuestionCard {
            lyric: card.lyrics.clone(),
            timestamp: env.ledger().timestamp(),
            kind: QuestionKind::Year,
            option_one: shuffled.get(0).unwrap(),
            option_two: shuffled.get(1).unwrap(),
            option_three: shuffled.get(2).unwrap(),
            option_four: shuffled.get(3).unwrap(),
        }
    }

    /// Converts a `u64` year value to its decimal string representation.
    /// Soroban's `no_std` environment has no format!/write! macros, so we
    /// build the string manually by repeated division.
    pub(crate) fn u64_to_string(env: &Env, mut n: u64) -> String {
        if n == 0 {
            return String::from_str(env, "0");
        }
        // Collect digits in reverse.
        let mut digits: [u8; 20] = [0u8; 20];
        let mut len = 0usize;
        while n > 0 {
            digits[len] = b'0' + (n % 10) as u8;
            n /= 10;
            len += 1;
        }
        // Reverse into a fixed-size array and build a `&str`.
        let mut buf: [u8; 20] = [0u8; 20];
        for i in 0..len {
            buf[i] = digits[len - 1 - i];
        }
        // SAFETY: all bytes are ASCII digits.
        let s = core::str::from_utf8(&buf[..len]).unwrap_or("0");
        String::from_str(env, s)
    }

    pub(crate) fn contains_string(v: &Vec<String>, target: &String) -> bool {
        for item in v.iter() {
            if item == *target {
                return true;
            }
        }
        false
    }

    /// LF-268: Fisher-Yates shuffle over a small (4-element) options list
    /// using the contract PRNG.
    pub(crate) fn shuffle_strings(env: &Env, arr: Vec<String>) -> Vec<String> {
        let mut result = arr;
        let mut j = result.len();
        while j > 1 {
            j -= 1;
            let rand_idx = env.prng().gen_range::<u64>(0..(j as u64 + 1)) as u32;
            if j != rand_idx {
                let a = result.get(j).unwrap();
                let b = result.get(rand_idx).unwrap();
                result.set(j, b);
                result.set(rand_idx, a);
            }
        }
        result
    }
    pub(crate) fn correct_option(env: &Env, question: &QuestionCard, choice: &Answer) -> u32 {
        let matches = |option: &String| match choice {
            Answer::Title(value) | Answer::Artist(value) => option == value,
            Answer::Year(value) => option == &Self::u64_to_string(env, *value),
        };
        let options = [
            &question.option_one,
            &question.option_two,
            &question.option_three,
            &question.option_four,
        ];
        for (index, option) in options.iter().enumerate() {
            if matches(option) {
                return (index + 1) as u32;
            }
        }
        0
    }
}

pub(crate) fn get_question(env: Env, caller: Address, round_id: u64) -> QuestionCard {
    caller.require_auth();
    if !LyricsFlip::is_round_player(&env, round_id, &caller) {
        panic_with_error!(env, Error::NotAParticipant);
    }
    let round = LyricsFlip::read_round(&env, round_id);
    if !round.is_started {
        panic_with_error!(env, Error::RoundNotStarted);
    }
    if round.next_card_index == 0 {
        panic_with_error!(env, Error::NoActiveCard);
    }
    let current_index = round.next_card_index - 1;
    let round_cards = LyricsFlip::read_round_cards(&env, round_id);
    let card_id = round_cards
        .get(current_index)
        .unwrap_or_else(|| panic_with_error!(env, Error::NoMoreCards));
    let card = LyricsFlip::read_card(&env, card_id);
    let kind = QuestionKind::Title;
    LyricsFlip::build_question_card(env, card, kind)
}

pub(crate) fn build_question_card(env: Env, card: Card, kind: QuestionKind) -> QuestionCard {
    let cards_count = LyricsFlip::index_len(&env, &Index::All) as u64;

    match kind {
        QuestionKind::Title => LyricsFlip::build_title_question(&env, card, cards_count),
        QuestionKind::Artist => LyricsFlip::build_artist_question(&env, card, cards_count),
        QuestionKind::Year => LyricsFlip::build_year_question(&env, card),
    }
}
