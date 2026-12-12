# Xordle roadmap

Make it easy for friends to join a room, play several rounds, and compare results. Start by clarifying what the server, WebSocket connection, and client each own so those features can build on the existing game.

To pick up work, jump to the relevant item and open its plan or PR when linked. Read the direct dependencies as needed. Each summary gives the starting point for a more detailed plan when the work comes up.

## Contents

- Architecture
  - [Round lifecycle and regression tests](#round-lifecycle-and-regression-tests)
  - [Typed WebSocket messages](#typed-websocket-messages)
  - [Stable seats and secure rejoining](#stable-seats-and-secure-rejoining)
  - [Server-owned deadlines](#server-owned-deadlines)
  - [Finished-round results](#finished-round-results)
- Gameplay
  - [Invites and lobby](#invites-and-lobby)
  - [Scored rematches](#scored-rematches)
  - [Guess feedback and game presets](#guess-feedback-and-game-presets)
  - [Post-round comparison](#post-round-comparison)
- Deferred
  - [Cooperative relay](#cooperative-relay)
  - [Asynchronous friend challenges](#asynchronous-friend-challenges)
- [Planning, PRs, and handoffs](#planning-prs-and-handoffs)

## Architecture

### Round lifecycle and regression tests

Give the server one place to decide when a round starts, accepts guesses, and finishes. Track room membership separately from eligibility to guess. Cover joining after a reset, an untimed round where everyone runs out of guesses, and Chain drawing the same answer twice. [Current round rules](xordle-express/src/util/XordleRoom.ts)

See the [implementation plan](docs/plans/round-lifecycle.md) and [PR #2](https://github.com/mlmar/xordle/pull/2).

**Done**

### Typed WebSocket messages

Define commands, guess outcomes, and a per-player snapshot in the shared workspace. Validate incoming commands at the WebSocket boundary. Use the same snapshot on join, reconnect, and updates. Reveal the answer when the round finishes and keep each board private until post-round comparison.

See the [implementation plan](docs/plans/typed-websocket-messages.md) and [PR #3](https://github.com/mlmar/xordle/pull/3).

**Done.** Requires [round lifecycle](#round-lifecycle-and-regression-tests).

### Stable seats and secure rejoining

Use a first-party session cookie so a player who refreshes during a round can return to the same seat, board, and score while the room exists. Decide what happens when another tab connects or someone new arrives mid-round. [Current reconnect handler](xordle-express/src/socket/SocketServer.ts)

See the [implementation plan](docs/plans/stable-seats.md) and [PR #4](https://github.com/mlmar/xordle/pull/4).

**Done.** Requires [typed WebSocket messages](#typed-websocket-messages).

### Server-owned deadlines

Have the server decide when the round ends and when clues expire. Let the client display the countdown from the server’s deadlines. Restore the clock on reconnect and preserve the pause when everyone leaves the room.

See the [implementation plan](docs/plans/server-owned-deadlines.md) and [PR #5](https://github.com/mlmar/xordle/pull/5).

**Done.** Requires [stable seats and secure rejoining](#stable-seats-and-secure-rejoining).

### Finished-round results

Keep a compact in-memory record of each player’s outcome, attempts, solve time, and final board. Series scoring and post-round comparisons can both use that record after the next round starts.

See the [implementation plan](docs/plans/finished-round-results.md) and [PR #6](https://github.com/mlmar/xordle/pull/6).

**Done.** Requires [stable seats and secure rejoining](#stable-seats-and-secure-rejoining) and [server-owned deadlines](#server-owned-deadlines).

## Gameplay

### Invites and lobby

Give the host a copyable room link and show who’s in the lobby. Tell guests when a room code is invalid or the room has expired.

**Planned.** Requires [typed WebSocket messages](#typed-websocket-messages).

### Scored rematches

Let the host start the next round in one click and show a running score. Explore best-of-five as the first series format.

**Planned.** Requires [finished-round results](#finished-round-results).

### Guess feedback and game presets

Keep a rejected guess editable and explain why it was rejected. Offer readable presets using the existing settings, show the active rules before play, and give players a clear warning when a clue is about to expire.

**Planned.** Guess feedback requires [typed WebSocket messages](#typed-websocket-messages). Clue warnings require [server-owned deadlines](#server-owned-deadlines).

### Post-round comparison

Show how each player finished and let everyone compare boards after the reveal, including rounds where nobody solved the word.

**Planned.** Requires [finished-round results](#finished-round-results).

## Deferred

### Cooperative relay

Explore a shared board where teammates take turns submitting guesses. Revisit after [scored rematches](#scored-rematches) establish a reliable flow across rounds.

**Deferred**

### Asynchronous friend challenges

Explore a shared link that lets friends play the same word at different times and compare results. Revisit after [post-round comparison](#post-round-comparison), when storing challenges and results across sessions has a clear purpose.

**Deferred**

## Planning, PRs, and handoffs

1. **Plan the item when it comes up.** Review the summary, its dependencies, and the relevant code. Work through choices with the developer, then save the agreed plan under `docs/plans/` and link it from the item. Use more than one plan if the changes can be reviewed independently.

   Lead the plan with a concrete scenario, such as a player refreshing mid-round. Explain the agreed behavior, who owns it in the code, and how to verify it. Put rationale next to the decision it explains.

2. **Deliver every change through a PR.** A PR may cover several items when they form one coherent change. A fresh-context subagent or separate agent runs `$review-workflow` for every PR. Give the reviewer the plan, acceptance checks, base ref, and diff. Send material fixes back for independent verification.

   Use `$pr-description` with the independent findings and the checks that ran. Lead with the outcome, link the related roadmap entries and plans, and describe what was reused and what was added. Tie checks and follow-ups to the relevant item when a PR covers several.

3. **Leave a clear place to resume.** Give the next developer, agent, or subagent the item, plan, branch or PR, and next unchecked acceptance criterion.

   After review, the person integrating the PR updates changed decisions or checks in the plan and changed scope or dependencies in the roadmap. Link the PR from each item it advances. Mark each item **Done** in the PR that satisfies its last acceptance check.
