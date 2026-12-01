# Typed WebSocket messages

A guest who joins or reconnects during a round receives one snapshot with the room phase, settings, timers, and their own board. The client uses that same shape for later updates. At the reveal, everyone sees the answer and standings. Each board stays private until the post-round comparison feature.

## Behavior

- Define client commands and server events in `@xordle/common`. Validate WebSocket frames before dispatch. Reject malformed payloads without changing room state, and keep membership, host permissions, and guess eligibility under the existing server rules.
- Use one per-recipient snapshot for create, join, reconnect, membership and settings changes, accepted guesses, timer ticks, finish, and reset. Keep the answer hidden until finish. Send a viewer-relative host flag and standings with names and attempts so reconnect IDs stay private.
- Send the submitter an explicit guess result for an accepted miss, accepted solve, unknown word, duplicate, or ineligible guess. Reuse the existing dictionary and board logic. Keep the existing guess-entry interaction.
- Validate and join a room in one command. Reconnect through the existing inactive player record, restoring the board and attempts before sending the snapshot. Send a typed failure for unavailable room entry. Keep the latest snapshot in the app so the game has its initial state on first render. Clear state on Back and the draft on reset.
- Release the client and server together. Older tabs refresh after the protocol changes. Stable seats, secure session cookies, host reassignment after an empty room resumes, server-owned deadlines, guess feedback, and board comparison belong to later roadmap items.

## Acceptance checks

- Extend socket and lifecycle tests to cover complete initial and subsequent snapshots, membership and settings updates, reconnect, malformed commands, and all guess outcomes. Compare both recipients' frames before reveal, after reveal, and after reset.
- Run the test suite, both workspace builds, client and test type checks, the compiled server import on Node 24, scoped ESLint, and `git diff --check`.
- Use two isolated `playwright-cli` WebKit sessions to join, refresh during play with a submitted row, reveal, reset, and play a clean rematch. Check that an unavailable room returns to the menu.
- Have a fresh-context reviewer run `$review-workflow` against the diff from `5333701` and independently verify material fixes. Record the review and test evidence in the draft PR.

[Back to the roadmap item](../../ROADMAP.md#typed-websocket-messages)
