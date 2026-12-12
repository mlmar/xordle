# Let the server enforce round and clue deadlines

Settings: One main-thread writer and a fresh-context reviewer. Mode: default.
Repository: Branch from the stable-seats PR. Compare this PR to that branch.

## 1. Objective and scope

A late guess cannot beat an expired clock even if a server callback runs late. Keep the 120-second game clock and 31-second clue clock. A clue expiry removes the oldest visible row and updates the keyboard without refunding attempts. Use the same timer state on join, refresh, and updates. The client renders the clock from that state. Results history, scoring, presets and clue warnings are outside this slice.

## 2. Acceptance criteria

| # | Observable outcome | Check method | Owner | Status |
| --- | --- | --- | --- | --- |
| D1 | A timed round ends at 120 seconds. A guess received at or after the deadline is rejected even before the timer callback runs. | Fake monotonic time and socket tests. | Main | Verified |
| D2 | An accepted guess resets the clue deadline. At expiry the oldest row and duplicate entry disappear. Attempts, remaining rows, and eligible Chain behavior are preserved. | Room lifecycle tests with exact boundaries and delayed callbacks. | Main | Verified |
| D3 | Disconnect freezes that player's clue clock. An empty room freezes the round clock until someone returns. Active timer settings preserve remaining time across off and on. | Fake time for empty pause, partial pause, seat recovery and setting changes. | Main | Verified |
| D4 | The visible clock updates without a snapshot every second. Server events still control eligibility, row removal and reveal. | Frame counts, WebKit countdown and refresh, shared type checks. | Main | Verified |

## 3. Verified findings

`XordleRoom.decrementCountdown` checks clue expiry before game expiry per tick. `Player.setCountdown` removes the oldest row and recomputes keys. `SocketServer` sends a snapshot every second. `Game` displays the server-pushed room number of seconds and clue fraction through the existing `GameBoard` progress bar. The typed handler accepts active setting changes even though the settings UI is in the lobby.

## 4. Units

| Unit | Destination | Build map | Required differences | Acceptance checks | Owner |
| --- | --- | --- | --- | --- | --- |
| Deadline state | `xordle-express/src/util/Countdown.ts`, `XordleRoom.ts`, `Player.ts`, `Room.ts` | Reuse room start, finish, remove and resume paths and `Player.removeOldest`. One countdown primitive serves round and clue clocks. | Store a monotonic deadline or remaining budget, schedule the earliest event, process due work in order, freeze or resume each relevant clock. | D1–D3 | Main |
| Transport | `xordle-common/types.ts`, `socketActions.ts`, `xordle-express/src/socket/SocketServer.ts`, `util/RoomUtil.ts` | Preserve the private snapshot and entry markers. Route timer changes through the existing broadcaster. | Send the sampled server time with deadline state. Resolve due events before commands and stop scheduling when the room expires. | D1, D4 | Main |
| Display | `xordle-vite/src/App.tsx`, `modules/Game.tsx`, `modules/GameBoard.tsx` | Anchor each snapshot on receipt and pass the derived seconds and progress to the existing game board. | Render with a local monotonic tick and clamp to zero. Keep gameplay authority on the server. | D4 | Main |

## 5. Reuse and invention log

Reuse the room lifecycle and clue row removal. The round and clue implementations both need the same pause/resume arithmetic, so use one small `Countdown.ts` class. Extend the existing deterministic tests to cover delayed callbacks and reconnect. Keep the existing board and progress UI.

## 6. Order and dependencies

Prove the game deadline and late-guess boundary, then add clue deadlines, room and player pause, settings changes, and the client display. Use stable seats from the prior PR.

## 7. Inventory

| Item | Source node or reference | How it changes | Item-specific check |
| --- | --- | --- | --- |
| Round clock | `START`, `END`, guesses, finish and room expiry | One-shot deadline, stopped when inactive | Just before, exactly at, delayed callback, no duplicate reveal |
| Clue clock | Player entry, accepted guess, Chain, disconnect and reconnect | Freeze or schedule the next oldest-row expiry | No reset on rejection, expired word reusable, attempts retained |
| Settings | `SETTINGS_UPDATE` | Toggle each countdown independently | Disable, spend wall time, resume from stored budget |
| Board UI | `App`, `Game`, `GameBoard` | Derive both displays from the sampled clock | Timer changes locally without per-second frames |

## 7a. Disposition matrix

| Legacy item | Disposition | Owner | Where documented |
| --- | --- | --- | --- |
| One-second server interval and countdown scalars | Replaced with monotonic deadlines and event snapshots | Room and client | Deadline tests |
| Clue order, Chain and attempts | Preserved | Player and room | Round lifecycle tests |
| Conventional empty-board progress | Deliberate change to a full bar while there is no clue to expire | Client | Clue tests and PR body |

## 8. Decisions to confirm

| Decision | Recommended default | Needed before | Status |
| --- | --- | --- | --- |
| Clock and tie behavior | Take one server clock reading before a guess. Process clues first at an exact tie, then finish before accepting further guesses. | Deadline core | Done |
| Pause behavior | Freeze a disconnected player's clue clock. Pause the round clock when the room is empty. Disable and re-enable from the stored remainder. | Lifecycle integration | Done |
| Wire shape | Send `serverTimeMs` and each applicable timer as `{ deadlineMs }` or `{ remainingMs }`. Disabled timers are null. | Protocol | Done |
| Clue cadence | Give the oldest visible row a full 31 seconds after a fresh accepted row or previous expiry. Keep the bar full when there are no rows. | Clue integration | Done |

## 9. Risks and escalation

Wall-clock changes must leave gameplay unaffected. A delayed callback may find several deadlines due. Apply them in timestamp order and ignore stale callbacks. The client's display can briefly lag network delivery, so all state transitions come from the server.

## 10. Checks plan

Main runs the Node tests, client/server/test type checks, builds, scoped ESLint and diff check. In bundled WebKit, verify the game clock moves locally and refresh restores a running clue clock and board. A fresh reviewer applies review-workflow and format.

## 11. Slice constraints

One PR. Retain timer setting names, answer reveal and the existing board UI. No results retention, new settings or layout changes.

## 12. Outputs

Roadmap-linked plan and draft PR, authoritative timer state and regression checks. QA uses the lobby and active board at `/` with timer settings on and off and a refresh during play.
