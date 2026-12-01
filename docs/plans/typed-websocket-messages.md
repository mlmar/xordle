# Give Xordle one typed WebSocket snapshot per player

**Settings.** Default workflow cadence, one main-thread writer, and one fresh-context read-only reviewer.

**Repository.** Branch from PR #2 at `5333701`. Keep the draft open against the default branch while the prerequisite is open. [PR #2](https://github.com/mlmar/xordle/pull/2) · [PR #3](https://github.com/mlmar/xordle/pull/3)

## 1. Objective and scope

A guest who joins or reconnects during a round should see the right board, settings, and timers immediately. Use the same per-player snapshot for later updates. Reveal the answer and standings at finish. Other players’ boards belong to post-round comparison.

Keep the existing game rules. Stable seats, secure session cookies, host reassignment after an empty room resumes, server-owned deadlines, and rejected-guess feedback stay with their roadmap items.

## 2. Acceptance criteria

| # | Observable outcome | Check method | Owner | Status |
| --- | --- | --- | --- | --- |
| 1 | Draft branches from PR #2 and both PRs point to `main` after the default branch rename. | Check commit ancestry and GitHub refs. | Main | Verified |
| 2 | Create, join, reconnect, and updates use one snapshot. Reconnect restores the board and attempts. | Socket tests and a two-player WebKit refresh. | Main | Verified |
| 3 | Each player sees their own board and no peer socket IDs. The answer appears at finish and clears at reset. | Compare frames for both recipients. | Main | Verified |
| 4 | Invalid frames leave state intact. Valid guesses distinguish misses, solves, unknown words, duplicates, and ineligible players. | Boundary and lifecycle tests. | Main | Verified |
| 5 | Lobby, settings, reveal, reset, and rematch work with the new protocol. | Full regression suite, WebKit smoke test, and independent review. | Main and reviewer | Verified |

## 3. Verified findings

PR #2 used separate settings, room, player, and guess events. The client verified room codes before joining. Its reconnect handler moved the inactive player record without entering the room. The app only used the shared host ID to determine whether the viewer could start or reset, and rendered standings by name and attempts. The agreed contract keeps peer connection IDs private.

## 4. Units

| Unit | Destination | Build map | Required differences | Acceptance checks | Owner |
| --- | --- | --- | --- | --- | --- |
| Branch and draft | Roadmap, plan, GitHub | Follow the existing plan and dependency link. | Branch at `5333701`. Open the draft against `master`, then rename the default branch. | 1 | Main |
| Shared protocol | `xordle-common` | Extend the existing action and type exports. | Define separate commands and events, typed settings, snapshots, and guess results. | 2–4 | Main |
| Server | Express WebSocket and room modules | Validate in the message handler. Use the existing room and player methods and snapshot sender. | Send a private snapshot and mark entry acknowledgments for the entrant only. Distinguish guess outcomes in the domain. | 2–4 | Main |
| Client | `SocketClient`, subscription hook, `App`, `Game` | Type the existing subscriptions. Store the snapshot in the app reducer and pass it to the game. | Join in one step. Retry briefly while the old socket closes. Ignore stale entry updates and count resets before the next render. | 2, 5 | Main |

## 5. Reuse and invention log

- Reuse the existing snapshot sender and room/player accessors. The new wire projection explicitly selects fields because room state contains private connection IDs.
- Reuse the action constants and subscriptions. Runtime command decoding is needed because WebSocket input arrives before TypeScript can check it.
- Reuse the existing guess and lifecycle methods. Return explicit outcomes because the old boolean could represent either an accepted miss or a rejection.
- Reuse the app reducer to track resets. A reset counter preserves the transition even when React batches the following start into the same render.

## 6. Order and dependencies

Open the draft and rename the default branch. Prove create and join with the shared snapshot, then migrate the remaining command paths. Run regressions and browser checks, and send fixes back for independent review. After PR #2 merges, verify the diff against `main` and replay only the new commits if the merge strategy leaves prerequisite commits in the comparison.

## 7. Inventory

| Item | Source node or reference | How it changes | Item-specific check |
| --- | --- | --- | --- |
| Connection and entry | `SET_ID`, `SET_NAME`, `CREATE`, `JOIN`, `RECONNECT` | Atomic entry with a marked snapshot or typed failure. If the previous connection still owns the seat, retry up to five times at 100 ms intervals. | Create, invalid code, Back, refresh, and consumed reconnect ID. |
| Membership and round | `LEAVE`, close, `SETTINGS_UPDATE`, `START`, `END`, timer tick | Send complete snapshots after state changes. | Settings, departures, expiry, reveal, and reset. |
| Guess | `ENTER_WORD` | Send a private result and publish fresh snapshots when accepted. | All outcomes, exact recipients, and unchanged board on rejection. |

## 7a. Disposition matrix

| Legacy item | Disposition | Owner | Where documented |
| --- | --- | --- | --- |
| Separate room, settings, and player pushes | Replaced by the snapshot event and sender-only guess outcome. | Client and server | Shared protocol |
| Public host and winner IDs | Replaced by a viewer-relative host flag and standings by name and attempts. | Server | Snapshot and privacy tests |
| Older tabs | Refresh after the coordinated client and server release. | Release | This plan |
| Additional boards and stable-seat policy | Deferred to later roadmap items. | Follow-up PRs | Roadmap |

## 8. Decisions to confirm

| Decision | Recommended default | Needed before | Status |
| --- | --- | --- | --- |
| Default branch | Open the draft against `master`, then rename it to `main`. | Draft PR | Done |
| Board visibility | Send only the recipient’s board in every round phase. | Protocol | Done |
| Rollout | Ship together and require a refresh for older tabs. | Cutover | Done |
| Placement | Save this plan in `docs/plans/` and extend existing modules and tests. | Implementation | Done |

## 9. Risks and escalation

Reconnect can restore an inactive player while the room exists. Live-tab takeover remains with stable seats. Keep the PR in draft while PR #2 is open.

## 10. Checks plan

Run `npm test`, both workspace builds, server/client/test type checks, a compiled server import under Node 24, scoped ESLint, and `git diff --check`. Use isolated `playwright-cli` WebKit sessions for lobby join, invalid room entry, refresh with a submitted row, reveal, reset, and rematch. Exercise queued room snapshots and a batched reset/start separately. Have a fresh-context reviewer run `$review-workflow` against `5333701` and verify material fixes.

## 11. Standing preferences

Use a single writer, a fresh-context reviewer for each PR, and the bundled Playwright browser with isolated profiles. Preserve the repository’s readability and comment guidance.

## 12. Outputs

Roadmap-linked plan, typed client and server protocol, regression coverage, and a draft PR with verification evidence. [Back to the roadmap item](../../ROADMAP.md#typed-websocket-messages)
