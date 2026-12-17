# Soroban contract API reference

This document summarizes the public contract interfaces for `lyricsflip` and `lyricsflip-nft`.

The canonical source of truth remains the Rust contract code in `onchain/contracts/lyricsflip/src/lib.rs` and `onchain/contracts/lyricsflip-nft/src/lib.rs`.

## Conventions

- `caller` and `from`/`approver` are the wallets that must sign the transaction.
- State changes that affect gameplay or ownership are noted under the relevant function.
- Events listed here are the public events emitted by the contracts.
- Examples use the Stellar CLI syntax for contract deployment and invocation.

## `lyricsflip` contract

### `__constructor(env: Env, owner: Address)`
- Signer: deployer identity only.
- State changes: sets contract owner and grants the owner the admin role.
- Errors: `AlreadyInitialized`.
- Events: none.
- Example:

```bash
stellar contract deploy \
  --wasm target/wasm32v1-none/release/lyricsflip.wasm \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- --owner <OWNER_ADDRESS>
```

### `get_round(env: Env, round_id: u64) -> Round`
- Signer: none.
- State changes: none.
- Errors: `NonExistingRound` if the id does not exist. Every other function that looks up a round by id can raise the same error.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-round --round_id 1
```

### `get_round_cards(env: Env, round_id: u64) -> Vec<u64>`
- Signer: none.
- State changes: none.
- Errors: none beyond invalid storage.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-round-cards --round_id 1
```

### `get_round_players(env: Env, round_id: u64) -> Vec<Address>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-round-players --round_id 1
```

### `get_players_round_count(env: Env, round_id: u64) -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-players-round-count --round_id 1
```

### `get_round_scores(env: Env, round_id: u64) -> Map<Address, u64>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-round-scores --round_id 1
```

### `finalize_round(env: Env, caller: Address, round_id: u64)`
- Signer: any round participant.
- State changes: marks the round completed, records final score winners, increments `rounds_won` for winners, marks round finalization.
- Errors: `NotAParticipant`, `RoundCancelled`, `RoundAlreadyFinalized`, `RoundNotReady`.
- Events: `RoundCompleted { round_id, winners, scores }`, then one `CardRevealed { round_id, index, card_id }` per round card (LF-278).
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- finalize-round --caller <PLAYER_ADDRESS> --round_id 1
```

### `get_cards_count(env: Env) -> u64`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-cards-count
```

### `get_round_count(env: Env) -> u64`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-round-count
```

### `get_genre_card_count(env: Env, genre: Genre) -> u32`
- Signer: none.
- State changes: none.
- Errors: `EmptyGenreCards` when the genre has no cards.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-genre-card-count --genre 1
```

### `get_rounds(env: Env, start: u64, limit: u32) -> Vec<Round>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-rounds --start 1 --limit 10
```

### `get_open_rounds(env: Env, start: u32, limit: u32) -> Vec<u64>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-open-rounds --start 0 --limit 10
```

### `get_max_players(env: Env) -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-max-players
```

### `get_nft_contract(env: Env) -> Option<Address>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-nft-contract
```

### `is_milestone_claimed(env: Env, player: Address, milestone: Milestone) -> bool`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- is-milestone-claimed --player <PLAYER_ADDRESS> --milestone 0
```

### `get_cards_per_round(env: Env) -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-cards-per-round
```

### `get_card(env: Env, card_id: u64) -> Card`
- Signer: none.
- State changes: none.
- Errors: `NonExistingCard` if the id has no stored card.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-card --card_id 1
```

### `get_question(env: Env, caller: Address, round_id: u64) -> QuestionCard`
- Signer: caller wallet (must be a round participant).
- State changes: none.
- Errors: `NotAParticipant`, `RoundNotStarted`, `NoActiveCard`, `NoMoreCards`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- get-question --caller <PLAYER_ADDRESS> --round_id 1
```

### `get_cards_of_genre(env: Env, genre: Genre) -> Vec<Card>`
- Signer: none.
- State changes: none.
- Errors: `EmptyGenreCards` when the genre is empty.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-cards-of-genre --genre 1
```

### `get_cards_of_artist(env: Env, artist: String) -> Vec<Card>`
- Signer: none.
- State changes: none.
- Errors: `ArtistCardsIsZero` when the artist has no cards.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-cards-of-artist --artist "Adele"
```

### `get_cards_of_a_year(env: Env, year: u64) -> Vec<Card>`
- Signer: none.
- State changes: none.
- Errors: `EmptyYearCards` when no cards match the year.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-cards-of-a-year --year 1999
```

### `get_player_stat(env: Env, player: Address) -> PlayerStats`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-player-stat --player <PLAYER_ADDRESS>
```

### `is_paused(env: Env) -> bool`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- is-paused
```

### `is_admin(env: Env, role: Role, address: Address) -> bool`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- is-admin --role 0 --address <PLAYER_ADDRESS>
```

### `pause(env: Env, caller: Address)`
- Signer: owner.
- State changes: sets `Paused`. Halts new rounds, joins and reward claims; refund and cancel paths stay open.
- Errors: `NotAuthorized`.
- Events: `Paused {}`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- pause --caller <OWNER_ADDRESS>
```

### `unpause(env: Env, caller: Address)`
- Signer: owner.
- State changes: clears `Paused`, resuming normal operation.
- Errors: `NotAuthorized`.
- Events: `Unpaused {}`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- unpause --caller <OWNER_ADDRESS>
```

### `create_round(env: Env, caller: Address, genre: Option<Genre>, invitees: Vec<Address>, wager_token: Option<Address>, wager_amount: i128) -> u64`
- Signer: caller wallet.
- State changes: creates a round, stores players and round cards, pushes round onto the open-round list.
- Errors: `NonExistingGenre` if a genre is missing, `AmountExceedsLimit`, `LimitMustBeGreaterThanZero` if the genre's card pool is exhausted.
- Events: `RoundCreated { round_id, admin, created_time }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- create-round --caller <PLAYER_ADDRESS> --genre 1 --invitees '[]' --wager_amount 0
```

### `create_round_with_filter(env: Env, caller: Address, filter: RoundFilter, difficulty: Option<u32>, invitees: Vec<Address>) -> u64`
- Signer: caller wallet.
- State changes: same as `create_round`, but cards are drawn from the subset matching `filter.genre`/`filter.decade` and the optional `difficulty`.
- Errors: `InvalidCardDifficulty`, `InvalidDecade`, `EmptyGenreCards`, `AmountExceedsLimit`, `InvalidCardsPerRound`.
- Events: `RoundCreated { round_id, admin, created_time }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- create-round-with-filter --caller <PLAYER_ADDRESS> \
     --filter '{"genre": 1, "decade": 1990}' --difficulty 2 --invitees '[]'
```

### `start_round(env: Env, caller: Address, round_id: u64)`
- Signer: round admin or any participant.
- State changes: marks the player ready; when all players are ready it sets `is_started`, `start_time`, `end_time`, and removes the round from open rounds.
- Errors: `RoundCancelled`, `AlreadyReady`, `NotAuthorized`.
- Events: `PlayerReady`, then `RoundStarted` when the lobby is fully ready.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- start-round --caller <PLAYER_ADDRESS> --round_id 1
```

### `join_round(env: Env, caller: Address, round_id: u64)`
- Signer: wallet of the joining player.
- State changes: appends the player to the round, subject to capacity and pending status.
- Errors (in check order): `Paused`, `NonExistingRound`, `RoundCancelled`, `RoundAlreadyStarted`, `LobbyExpired`, `RoundAlreadyJoined`, `RoundFull`, `InvalidInvite`.
- Events: `RoundJoined`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- join-round --caller <PLAYER_ADDRESS> --round_id 1
```

### `leave_round(env: Env, caller: Address, round_id: u64)`
- Signer: active non-admin participant.
- State changes: removes the player, clears ready state, refunds the wager stub.
- Errors: `AdminCannotLeave`, `NotAParticipant`, `RoundCancelled` and pending-state rejections.
- Events: `RoundLeft`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- leave-round --caller <PLAYER_ADDRESS> --round_id 1
```

### `cancel_round(env: Env, caller: Address, round_id: u64)`
- Signer: round admin, or any player after lobby timeout.
- State changes: marks round cancelled, removes it from open rounds, refunds players.
- Errors: `LobbyTimeoutNotReached`, `RoundCancelled`.
- Events: `RoundCancelled`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- cancel-round --caller <PLAYER_ADDRESS> --round_id 1
```

### `next_card(env: Env, round_id: u64) -> QuestionCard`
- Signer: none (read-like action, but it mutates stored round state).
- State changes: advances `next_card_index` and sets the current card start time.
- Return value contains only the lyric, question kind and four shuffled options;
  it never contains title, artist or year for an active card.
- Errors: `RoundNotStarted`, `RoundCompleted`.
- Events: `CardDrawn { round_id, index }` (no card id; see `CardRevealed`).
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- next-card --round_id 1
```

### `set_cards_per_round(env: Env, caller: Address, value: u32)`
- Signer: admin wallet.
- State changes: updates the configured cards-per-round value.
- Errors: `InvalidCardsPerRound` and admin authorization failures.
- Events: `CardsPerRoundUpdated { value }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <ADMIN_IDENTITY> \
  --network testnet \
  -- set-cards-per-round --caller <ADMIN_ADDRESS> --value 5
```

### `add_card(env: Env, caller: Address, card: Card) -> u64`
- Signer: admin wallet.
- State changes: inserts a card into the canonical catalogue and indexes it by genre, artist, year.
- Errors: `InvalidCardTitle`, `InvalidCardArtist`, `InvalidCardLyrics`, `LyricsTooLong`, `InvalidCardYear`, `InvalidCardDifficulty`, and admin authorization failures.
- Events: `CardAdded`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <ADMIN_IDENTITY> \
  --network testnet \
  -- add-card --caller <ADMIN_ADDRESS> --card '{"card_id":0,"genre":1,"artist":"Adele","title":"Hello","year":2015,"lyrics":"Hello, it's me"}'
```

### `add_cards(env: Env, caller: Address, cards: Vec<Card>) -> Vec<u64>`
- Signer: admin wallet.
- State changes: inserts a batch of cards.
- Errors: `BatchTooLarge` and validation failures. A row whose `year` is outside
  the shared catalog range (`cards::catalog_year_ceiling`) rejects the whole
  batch with `InvalidCardYear`, so no card of the batch is imported.
- Events: per-card `CardAdded` events; `CardImportRejected { row, year, total }`
  as a diagnostic when the batch is rejected on the year policy.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <ADMIN_IDENTITY> \
  --network testnet \
  -- add-cards --caller <ADMIN_ADDRESS> --cards '[{"card_id":0,"genre":1,"artist":"Adele","title":"Hello","year":2015,"lyrics":"Hello, it\'s me"}]'
```

### `update_card(env: Env, caller: Address, card_id: u64, card: Card)`
- Signer: admin wallet.
- State changes: replaces the canonical card metadata and reindexes the card in
  all seven index lists, including the decade/difficulty/genre+decade filter
  indexes. Validation runs first, so a rejected edit changes no index and the
  card keeps answering every lookup with its previous field values.
- Errors: `DuplicateCard`, `InvalidCardTitle`, `InvalidCardArtist`, `InvalidCardLyrics`, `LyricsTooLong`, `InvalidCardYear`, `InvalidCardDifficulty`, admin authorization failures.
- Errors: `DuplicateCard`, `CardInActiveRound` (LF-176: title/artist/year cannot change while a non-finalized round still references the card), validation failures, admin authorization failures.
- Events: `CardUpdated { card_id, genre }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <ADMIN_IDENTITY> \
  --network testnet \
  -- update-card --caller <ADMIN_ADDRESS> --card_id 1 --card '{"card_id":1,"genre":1,"artist":"Adele","title":"Hello","year":2015,"lyrics":"Hello, it\'s me"}'
```

### `remove_card(env: Env, caller: Address, card_id: u64)`
- Signer: admin wallet.
- State changes: soft-removes the card (LF-176). The card is dropped from every index and from all future draws and `get_card`, but its stored entry is kept so rounds that already drew it can still be read and graded. The id is never reused.
- Errors: `NonExistingCard` and admin authorization failures.
- Events: `CardRemoved { card_id }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <ADMIN_IDENTITY> \
  --network testnet \
  -- remove-card --caller <ADMIN_ADDRESS> --card_id 1
```

### `set_role(env: Env, caller: Address, recipient: Address, role: Role, is_enable: bool)`
- Signer: owner wallet.
- State changes: flips the admin flag for `recipient`.
- Errors: owner-only failures.
- Events: `RoleUpdated { account, role, enabled }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- set-role --caller <OWNER_ADDRESS> --recipient <PLAYER_ADDRESS> --role 0 --is_enable true
```

### `owner(env: Env) -> Address`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- owner
```

### `pending_owner(env: Env) -> Option<Address>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- pending-owner
```

### `version() -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- version
```

### `transfer_ownership(env: Env, caller: Address, new_owner: Address)`
- Signer: current owner.
- State changes: stores the pending owner and emits the ownership-transfer start event.
- Errors: owner-only failures.
- Events: `OwnershipTransferStarted { owner, pending_owner }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- transfer-ownership --caller <OWNER_ADDRESS> --new_owner <NEW_OWNER_ADDRESS>
```

### `accept_ownership(env: Env, caller: Address)`
- Signer: pending owner.
- State changes: swaps the owner and sets the admin role on the new owner.
- Errors: `NotPendingOwner`.
- Events: `OwnershipTransferred { old_owner, new_owner }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <NEW_OWNER_IDENTITY> \
  --network testnet \
  -- accept-ownership --caller <NEW_OWNER_ADDRESS>
```

### `upgrade(env: Env, caller: Address, new_wasm_hash: BytesN<32>)`
- Signer: owner wallet.
- State changes: replaces the contract wasm in place while preserving storage.
- Errors: owner-only failures.
- Events: none.
- Example:

```bash
HASH=$(stellar contract upload \
  --wasm target/wasm32v1-none/release/lyricsflip.wasm \
  --source <OWNER_IDENTITY> \
  --network testnet)
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- upgrade --caller <OWNER_ADDRESS> --new_wasm_hash $HASH
```

### `submit_answer(env: Env, caller: Address, round_id: u64, answer: Answer) -> bool`
- Signer: player wallet.
- State changes: records the answer, updates score and current streak, and may finalize round scoring after answer processing.
- Errors: `NotAParticipant`, `RoundNotStarted`, `RoundAlreadyFinalized`, `RoundCompleted`, `NoActiveCard`, `AlreadyAnswered`.
- Events: `AnswerSubmitted { round_id, player, correct, points }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- submit-answer --caller <PLAYER_ADDRESS> --round_id 1 --answer '{"title":"Hello"}'
```

### `set_max_players(env: Env, caller: Address, value: u32)`
- Signer: owner wallet.
- State changes: stores the new maximum round size.
- Errors: `InvalidMaxPlayers` and owner-only failures.
- Events: none in the documented public events.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- set-max-players --caller <OWNER_ADDRESS> --value 8
```

### `set_nft_contract(env: Env, caller: Address, nft_contract: Address)`
- Signer: owner wallet.
- State changes: stores the NFT reward contract address.
- Errors: owner-only failures.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- set-nft-contract --caller <OWNER_ADDRESS> --nft_contract <NFT_CONTRACT_ID>
```

### `claim_reward(env: Env, caller: Address, milestone: Milestone) -> u128`
- Signer: the player claiming the reward.
- State changes: marks the milestone as claimed and mints an NFT via the registered minter contract.
- Errors: `NftContractNotSet`, `MilestoneAlreadyClaimed`, `MilestoneNotReached`.
- Events: `RewardClaimed { player, milestone, token_id }`.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <PLAYER_IDENTITY> \
  --network testnet \
  -- claim-reward --caller <PLAYER_ADDRESS> --milestone 0
```

### `build_question_card(env: Env, card: Card, kind: QuestionKind) -> QuestionCard`
- Signer: none.
- State changes: none; returns a shuffled multiple-choice prompt plus one correct answer and
  distractors. Distractors come from a bounded walk of the candidate pool: same-genre cards are
  sampled first, a sparse sample widens to the rest of the catalogue, and each card is examined at
  most once, so the call terminates inside the default CPU budget instead of reseeding forever.
- Errors: `NotEnoughDistinctCards` when the pool cannot offer three answers distinct from the
  correct one after case folding. That is the documented insufficient-pool result: widen the
  catalogue (or reuse an existing question) rather than retrying the call.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <LYRICSFLIP_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- build-question-card --card '{"card_id":1,"genre":1,"artist":"Adele","title":"Hello","year":2015,"lyrics":"Hello, it\'s me"}' --kind 0
```

## `lyricsflip-nft` contract

### `__constructor(env: Env, owner: Address, minter: Address, token_name: String, token_symbol: String, base_uri: String)`
- Signer: deployer identity only.
- State changes: stores owner, permitted minter, token metadata, and initial token count.
- Errors: `AlreadyInitialized`, `BaseUriTooLong`, `InvalidBaseUri`.
- Events: none.
- Example:

```bash
stellar contract deploy \
  --wasm target/wasm32v1-none/release/lyricsflip_nft.wasm \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- --owner <OWNER_ADDRESS> --minter <LYRICSFLIP_CONTRACT_ID> \
     --token_name "LyricsFlip" --token_symbol "LFLIP" --base_uri "https://example.com/metadata/"
```

### `mint(env: Env, caller: Address, recipient: Address, kind: u32) -> u128`
- Signer: the minter contract or designated minter wallet.
- State changes: increments the token count, assigns ownership, updates the recipient balance, and records `kind` (the `Milestone` discriminant this badge represents; see LF-168).
- Errors: `NotMinter`, `TokenAlreadyExists`.
- Events: `NftMinted { token_id, recipient }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <MINTER_IDENTITY> \
  --network testnet \
  -- mint --caller <LYRICSFLIP_CONTRACT_ID> --recipient <PLAYER_ADDRESS> --kind 0
```

### `owner_of(env: Env, token_id: u128) -> Address`
- Signer: none.
- State changes: none.
- Errors: `TokenDoesNotExist`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- owner-of --token_id 1
```

### `token_kind(env: Env, token_id: u128) -> u32`
- Signer: none.
- State changes: none.
- Errors: `TokenDoesNotExist` (via `owner_of`).
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- token-kind --token_id 1
```

### `balance(env: Env, owner: Address) -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- balance --owner <PLAYER_ADDRESS>
```

### `tokens_of_owner(env: Env, owner: Address, start: u32, limit: u32) -> Vec<u128>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- tokens-of-owner --owner <PLAYER_ADDRESS> --start 0 --limit 50
```

### `transfer(env: Env, from: Address, to: Address, token_id: u128)`
- Signer: none (always rejected before auth is checked).
- State changes: none. Achievement badges are soulbound (LF-169) — this always panics.
- Errors: `NonTransferable`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- transfer --from <PLAYER_ADDRESS> --to <RECIPIENT_ADDRESS> --token_id 1
```

### `transfer_from(env: Env, spender: Address, from: Address, to: Address, token_id: u128)`
- Signer: none (always rejected before auth is checked).
- State changes: none. Achievement badges are soulbound (LF-169) — this always panics.
- Errors: `NonTransferable`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <SPENDER_IDENTITY> \
  --network testnet \
  -- transfer-from --spender <SPENDER_ADDRESS> --from <OWNER_ADDRESS> --to <RECIPIENT_ADDRESS> --token_id 1
```

### `burn(env: Env, owner: Address, token_id: u128)`
- Signer: `owner` wallet.
- State changes: removes the token's ownership and approval records and decrements the owner's balance.
- Errors: `IncorrectOwner`, `InsufficientBalance` (defensive — the balance check can't actually fail given the preceding ownership check).
- Events: `Burn { token_id, owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- burn --owner <OWNER_ADDRESS> --token_id 1
```

### `burn_from(env: Env, spender: Address, owner: Address, token_id: u128)`
- Signer: `spender` wallet. Must be `owner`, the contract owner (badge revocation), an approved spender for the token, or an approved operator for all of `owner`'s tokens.
- State changes: same as `burn`.
- Errors: `InsufficientApproval`, `IncorrectOwner`.
- Events: `Burn { token_id, owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <SPENDER_IDENTITY> \
  --network testnet \
  -- burn-from --spender <SPENDER_ADDRESS> --owner <OWNER_ADDRESS> --token_id 1
```

### `approve(env: Env, approver: Address, approved: Address, token_id: u128, live_until_ledger: u32)`
- Signer: none (always rejected).
- State changes: none. Achievement badges are soulbound (LF-169) — this always panics.
- Errors: `NonTransferable` always; `InvalidLiveUntilLedger` and the `Approve` event exist in the contract's types but are unreachable while the soulbound panic fires first.
- Events: none reachable.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- approve --approver <OWNER_ADDRESS> --approved <SPENDER_ADDRESS> --token_id 1 --live_until_ledger 1000000
```

### `approve_for_all(env: Env, owner: Address, operator: Address, live_until_ledger: u32)`
- Signer: none (always rejected).
- State changes: none. Achievement badges are soulbound (LF-169) — this always panics.
- Errors: `NonTransferable` always; the `ApproveForAll` event exists in the contract's types but is unreachable while the soulbound panic fires first.
- Events: none reachable.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- approve-for-all --owner <OWNER_ADDRESS> --operator <OPERATOR_ADDRESS> --live_until_ledger 1000000
```

### `get_approved(env: Env, token_id: u128) -> Option<Address>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- get-approved --token_id 1
```

### `is_approved_for_all(env: Env, owner: Address, operator: Address) -> bool`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- is-approved-for-all --owner <OWNER_ADDRESS> --operator <OPERATOR_ADDRESS>
```

### `token_name(env: Env) -> String`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- token-name
```

### `token_symbol(env: Env) -> String`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- token-symbol
```

### `base_uri(env: Env) -> String`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- base-uri
```

### `token_uri(env: Env, token_id: u128) -> String`
- Signer: none.
- State changes: none.
- Errors: `TokenDoesNotExist`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- token-uri --token_id 1
```

### `token_count(env: Env) -> u128`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- token-count
```

### `owner(env: Env) -> Address`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- owner
```

### `minter(env: Env) -> Address`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- minter
```

### `pending_owner(env: Env) -> Option<Address>`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- pending-owner
```

### `version() -> u32`
- Signer: none.
- State changes: none.
- Errors: none.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <READONLY_IDENTITY> \
  --network testnet \
  -- version
```

### `set_base_uri(env: Env, caller: Address, base_uri: String)`
- Signer: owner wallet.
- State changes: updates the metadata base URL.
- Errors: `BaseUriTooLong`, `InvalidBaseUri`, `NotOwner`.
- Events: none.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- set-base-uri --caller <OWNER_ADDRESS> --base_uri "https://example.com/metadata/"
```

### `pause(env: Env, caller: Address)`
- Signer: owner wallet.
- State changes: sets `Paused`.
- Errors: `NotOwner`.
- Events: `Paused { owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- pause --caller <OWNER_ADDRESS>
```

### `unpause(env: Env, caller: Address)`
- Signer: owner wallet.
- State changes: clears `Paused`.
- Errors: `NotOwner`.
- Events: `Unpaused { owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- unpause --caller <OWNER_ADDRESS>
```

### `set_minter(env: Env, caller: Address, new_minter: Address)`
- Signer: owner wallet.
- State changes: rotates the allowed minter and emits the minter-change event.
- Errors: `NotOwner`.
- Events: `MinterUpdated { old_minter, new_minter }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- set-minter --caller <OWNER_ADDRESS> --new_minter <NEW_MINTER_ADDRESS>
```

### `transfer_ownership(env: Env, caller: Address, new_owner: Address)`
- Signer: owner wallet.
- State changes: records a pending owner.
- Errors: owner-only failures.
- Events: `OwnershipTransferStarted { owner, pending_owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- transfer-ownership --caller <OWNER_ADDRESS> --new_owner <NEW_OWNER_ADDRESS>
```

### `accept_ownership(env: Env, caller: Address)`
- Signer: pending owner.
- State changes: adopts the new owner and clears the pending owner slot.
- Errors: `NotPendingOwner`.
- Events: `OwnershipTransferred { old_owner, new_owner }`.
- Example:

```bash
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <NEW_OWNER_IDENTITY> \
  --network testnet \
  -- accept-ownership --caller <NEW_OWNER_ADDRESS>
```

### `upgrade(env: Env, caller: Address, new_wasm_hash: BytesN<32>)`
- Signer: owner wallet.
- State changes: swaps the wasm underlying the contract while preserving storage.
- Errors: owner-only failures.
- Events: none.
- Example:

```bash
HASH=$(stellar contract upload \
  --wasm target/wasm32v1-none/release/lyricsflip_nft.wasm \
  --source <OWNER_IDENTITY> \
  --network testnet)
stellar contract invoke \
  --id <NFT_CONTRACT_ID> \
  --source <OWNER_IDENTITY> \
  --network testnet \
  -- upgrade --caller <OWNER_ADDRESS> --new_wasm_hash $HASH
```


## `lyricsflip-escrow` contract

The escrow contract is owned by the game contract. Its lifecycle is `Open → Locked → Settled`; an open or locked round may instead transition to `Cancelled`.

### Lifecycle and token movement

- `create_round(round_id, creator, token, pot)` registers a round and emits `EscrowRoundCreated`. The initial pot must already be held by escrow.
- `deposit(caller, round_id, amount)` transfers tokens into escrow while the round is `Open` and emits `Deposited`.
- `lock_round(round_id)` is owner-only, rejects any non-`Open` round, and emits `Locked`.
- `refund(caller, round_id)` returns that caller's recorded deposit while the round is `Open` and emits `Refunded`.
- `cancel_round(round_id)` is owner-only for `Open` or `Locked` rounds. It refunds every depositor exactly once, emits one `Refunded` event per transfer, then emits `Cancelled`.
- `settle_round(round_id, winners)` is owner-only and requires `Locked`. It transfers the protocol fee immediately, records the configurable claim deadline, and emits `Settled`. Passing an empty winner list invokes the no-winner refund path and cancels the round with no fee.
- `claim_winnings(caller, round_id)` pays a winner before the deadline and emits `Claimed`. The fee is never charged during a claim.
- `sweep_unclaimed(round_id)` is callable at or after the claim deadline and transfers every remaining winner share to the treasury, emitting `Swept`. A swept round rejects later claims.

Every persistent round read and write extends the round entry TTL by 30 days, and every configuration read/write extends instance TTL by 30 days. The default claim deadline is 90 days and can be changed for future settlements with `set_claim_deadline(seconds)`.

### Escrow events

The typed `#[contractevent]` events are `EscrowRoundCreated`, `Deposited`, `Locked`, `Settled`, `Refunded`, `Cancelled`, `Claimed`, and `Swept`. They are emitted for every escrow token movement and lifecycle transition so indexers can reconcile escrow balances without relying on legacy untyped events.

## Additional `lyricsflip` and `lyricsflip-nft` API items

### Functions
- `answer_and_next(env: Env, player: Address, round_id: u64, card_id: u64, selected_index: u32)`: Submit answer and advance to the next card.
- `create_round_with_max_players(env: Env, creator: Address, genre: Genre, wager: i128, max_players: u32, is_private: bool)`: Create round with custom player limit.
- `create_solo_round(env: Env, player: Address, genre: Genre)`: Create a single player solo round.
- `get_admins(env: Env) -> Vec<Address>`: List all active admin addresses.
- `get_answer_window(env: Env) -> u64`: Get configured per-card answer window in seconds.
- `get_cards_by_genre(env: Env, genre: Genre, page: u32, limit: u32) -> Vec<Card>`: Paginated query for cards of a given genre.
- `get_lobby_timeout(env: Env) -> u64`: Get configured lobby timeout in seconds.
- `get_player_rounds(env: Env, player: Address) -> Vec<u64>`: Get round IDs for rounds played by an address.
- `get_round_buffer(env: Env) -> u64`: Get configured latency buffer in seconds.
- `get_round_duration(env: Env) -> u64`: Get configured round duration in seconds.
- `get_round_summary(env: Env, round_id: u64) -> RoundSummary`: Get round summary view.
- `migrate(env: Env, caller: Address)`: Execute storage schema migration.
- `migrate_legacy_admins(env: Env, caller: Address)`: Migrate legacy admin keys to new list storage.
- `reset_milestone(env: Env, caller: Address, player: Address, milestone: Milestone)`: Admin function to reset a claimed milestone.
- `schema_version(env: Env) -> u32`: Get contract storage schema version.
- `set_answer_window(env: Env, caller: Address, seconds: u64)`: Set per-card answer window.
- `set_escrow_contract(env: Env, caller: Address, escrow: Address)`: Set linked escrow contract address.
- `set_lobby_timeout(env: Env, caller: Address, seconds: u64)`: Set lobby timeout.
- `set_round_buffer(env: Env, caller: Address, seconds: u64)`: Set latency buffer.
- `set_round_duration(env: Env, caller: Address, seconds: u64)`: Set round duration override.

### Errors
- `InvalidAnswerWindow`: Answer window out of bounds.
- `InvalidLobbyTimeout`: Lobby timeout out of bounds.
- `InvalidRoundDuration`: Round duration out of bounds.
- `MaxPlayersTooHigh`: Requested max players exceeds limits.
- `TooManyOpenRounds`: Caller has too many active open rounds.

### Events
- `AnswerWindowUpdated`: Emitted when answer window configuration is updated.
- `ContractUpgraded`: Emitted when contract WASM code is upgraded.
- `EscrowContractUpdated`: Emitted when linked escrow contract address changes.
- `LobbyTimeoutUpdated`: Emitted when lobby timeout is updated.
- `MaxPlayersUpdated`: Emitted when max players configuration changes.
- `MilestoneReset`: Emitted when an admin resets a player milestone.
- `NftContractUpdated`: Emitted when linked NFT contract address changes.
- `RoundBufferUpdated`: Emitted when latency buffer configuration is updated.
- `RoundDurationUpdated`: Emitted when round duration configuration is updated.
- `SchemaMigrated`: Emitted upon successful storage schema migration.
