# 0004. Guesses are idempotent and safe across tabs

**Status:** accepted

## Context

Phones drop requests. A guess whose response is lost gets retried, and without care that retry spends a second
guess. Two open tabs can also guess at the same moment and overwrite each other's progress.

## Decision

Guess requests carry an optional client-generated `requestId`. The server records it with the guess; a retry with
the same id does not guess again, and the same id with a different guess returns 409. What a retry returns
differs by game: Letter Jacket returns the original guess's result, and the player games return the round's current
state, which includes that guess. The player
games save a guess with a compare-and-swap. The update applies only if the stored guess list has not changed
since it was read. Otherwise the server evaluates the guess again on the fresh state (`GameService.GuessAsync`). New
results rely on the unique `(UserKey, PuzzleId)` index. Numbers Don't Lie moves also send an expected revision;
the same move sent twice at once returns the saved round to both, and a different one gets 409.

## Consequences

- A retried request never costs a guess, and concurrent tabs cannot lose each other's guesses.
- The guard works across several API instances and needed no new columns, because the request id is stored inside the
  existing guess JSON.
- Older clients that omit `requestId` still work, without the retry protection.
