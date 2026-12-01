# Round lifecycle and regression tests

A guest who joins after the host resets waits in the lobby. An untimed race reveals the answer when everyone runs out of guesses. With Chain enabled, the previous answer opens the next round as a clue against a different answer.

## Behavior

- `XordleRoom` owns the lobby, active, and finished states. Membership, round participation, and eligibility to guess are tracked separately. New players can join an active round. A returning participant keeps their board, attempts, and eligibility.
- The server accepts guesses only from eligible players in an active round. A first winner in that mode, the game timer expiring, or a round with connected players and nobody eligible ends play. Finishing stops the interval and reveals the answer with the recorded winners. When everyone leaves, the room pauses and keeps its existing expiry policy.
- Reset clears boards and returns players to the lobby. The next Chain draw excludes the previous answer, which counts as one opening attempt for each player present when the round starts.
- The game view subscribes to room events before sending its join command. WebSockets deliver the joining player's state and publish final and reset snapshots immediately. Keep existing room updates and guess acknowledgments so an already-open client can still clear its draft on reset. React uses player state to gate input.

## Acceptance checks

- Use `npm test` to cover joining after reset or finish, active joins, rejoining with preserved state, rejected guesses, round finish paths, all-player departure and restore, and a repeated Chain draw.
- Run the server and client workspace builds and `git diff --check`.
- In two isolated local `playwright-cli` sessions, exhaust both players' attempts in an untimed race and check the reveal and disabled input. Reset and rejoin as the guest, then confirm the guest waits for the next start. Check that the new round starts with a clear board and draft.
- Have a fresh-context reviewer run `$review-workflow` against the diff and verify material fixes. Use `$pr-description` with the resulting review and verification evidence.

[Back to the roadmap item](../../ROADMAP.md#round-lifecycle-and-regression-tests)
