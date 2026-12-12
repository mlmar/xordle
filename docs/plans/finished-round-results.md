# Keep the latest completed round after reset and rematch

Settings: One main-thread writer and a fresh-context reviewer. Mode: default.
Repository: Branch from the server-owned deadlines PR after stable seats. Compare to the deadlines branch.

## 1. Objective and scope

When a round finishes, store a compact server-only record of the answer, finish reason and player outcomes. Include the stable seat, display name, attempts, solve time when solved and final visible board for each participant. Keep the latest completed record through reset and the next start. Scoring, board comparison UI, public result messages and persistence are outside this slice.

## 2. Acceptance criteria

| # | Observable outcome | Check method | Owner | Status |
| --- | --- | --- | --- | --- |
| R1 | First-solve, time-limit and no-eligible-player finishes create distinct records. Records include solved, exhausted and unfinished participants, including disconnected or departed participants. | Deterministic room tests with winners and no winners. | Main | Verified |
| R2 | Solve elapsed time uses the server round clock, includes untimed rounds, excludes empty-room pauses and remains fixed after solving. | Fake monotonic time and active late-join cases. | Main | Verified |
| R3 | Finished records use copied final board rows, survive reset/start, and get replaced at the next completion. Aborting an active round leaves the preceding record intact. | Mutation, Chain, expired clue and retention tests. | Main | Verified |
| R4 | The existing standings and answer reveal are unchanged. A socket receives only its own board even after finish. | Existing and extended recipient frame assertions. | Main | Verified |

## 3. Verified findings

`XordleRoom` has a single finish transition, tracks participants in a `Set<Player>`, and loses `winOrder` and player state on `end`. `Player.history` is the visible board and may contain fewer rows than attempts. Stable seats provide identity and deadlines provide an authoritative elapsed-time source. The socket projection already exposes only the viewer's board.

## 4. Units

| Unit | Destination | Build map | Required differences | Acceptance checks | Owner |
| --- | --- | --- | --- | --- | --- |
| Result state | `xordle-express/src/util/XordleRoom.ts`, server-only result types adjacent to it | Track metadata alongside the existing round participants and `winOrder`. Use the accepted-guess path and the central finish transition. | Save finish reason, stable seat and copied board with a room-local round number and persisted solver order. | R1–R3 | Main |
| Elapsed time | `XordleRoom.start`, pause/resume and guess reconciliation | Use the same monotonic sample used for deadline decisions. | Count elapsed round time even when the game timer is disabled. Subtract empty-room pauses. | R2 | Main |
| Wire invariants | `SocketServer.sendPlayerSnapshots`, socket tests | Keep existing typed snapshot projection and reveal gates. | Verify finished records stay private and results remain after reset without changing frames. | R3–R4 | Main |

## 5. Reuse and invention log

Reuse the existing participant set, standings order, Player board and round clock. Reshape the participant set to hold the metadata that cannot be recovered from public standings, including solve time and exhaustion. Add server-only result types alongside the round model and extend lifecycle tests for retention and privacy.

## 6. Order and dependencies

Capture a first-solve result using stable seats and the server clock. Extend to exhaustion and timed finishes, then verify no-winner, aborted and subsequent rounds and snapshot privacy.

## 7. Inventory

| Item | Source node or reference | How it changes | Item-specific check |
| --- | --- | --- | --- |
| Participants | Round start, active join, close and leave | Keep one entry per stable eligible seat | Rejoin and same names stay distinct |
| Terminal causes | First solve, game expiry, no eligible players, active reset | Record the three completed causes and preserve a prior result on abort | Test each cause |
| Boards and attempts | `Player.history`, accepted and expired guesses, Chain | Deep-copy visible final rows and keep authoritative attempt total | Attempts can exceed visible rows |
| Existing reveal | `RoomSnapshot`, `Game` | Keep recipient-private boards and reveal behavior | Compare two socket frames |

## 7a. Disposition matrix

| Legacy item | Disposition | Owner | Where documented |
| --- | --- | --- | --- |
| Mutable live standings and board | Preserved for the existing UI | Server and client | Socket tests |
| Completed state discarded on reset | Retain just the latest completed result | Room | Results tests |
| Public history, score and comparison | Deferred | Future roadmap items | Roadmap |

## 8. Decisions to confirm

| Decision | Recommended default | Needed before | Status |
| --- | --- | --- | --- |
| Retention and placement | One in-memory record per room in `XordleRoom.ts`, exposed only by a read accessor. | Result model | Done |
| Classification | Solved, exhausted or unfinished. Include disconnected and departed participants. A reset of an active round is an abort. | Finish and reset | Done |
| Solve time | Monotonic milliseconds since round start less whole-room pauses, including for late joiners and untimed rounds. | Accepted guess | Done |
| Board and ranking | Record the visible final board, total attempts, and current solved order. Keep existing rank and standings. | Result model | Done |

## 9. Risks and escalation

Capture before any reset or board mutation. Keep the record private and avoid retaining unbounded rematch history. Do not infer eligibility changes from winner order alone.

## 10. Checks plan

Main runs Node tests, type checks, builds, scoped ESLint and diff check. Recheck reveal and rematch interaction in bundled WebKit. A fresh-context reviewer applies review-workflow and format to the results diff.

## 11. Slice constraints

One PR. Internal record only. Retain current UI and transport shape. No persistence, new screens, public player boards or scoring.

## 12. Outputs

Roadmap-linked plan, private room result data, regression cases and draft PR. Existing `/` reveal and restart remain the browser smoke scenarios.
