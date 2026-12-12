# Restore a player's seat after a refresh

Settings: One main-thread writer, read-only discovery, and one fresh-context reviewer per PR. Mode: default.
Repository: Branch from the typed WebSocket PR at `84dadbf`. The round lifecycle and typed WebSocket PRs land first.

## 1. Objective and scope

When a player refreshes during a round, restore their submitted board, attempts, eligibility, and seat. Preserve the host on a quick refresh even if the old connection closes first. Use a first-party cookie to resume the seat. A second tab in the same browser can take over the seat. A new browser joining during play gets its own board under the existing late-join rules. Accounts, durable rooms, cross-device identity, and game timer changes are outside this slice.

## 2. Acceptance criteria

| # | Observable outcome | Check method | Owner | Status |
| --- | --- | --- | --- | --- |
| S1 | A valid same-origin browser session resumes the same seat. A missing or invalid session, the wrong origin, and legacy reconnect IDs cannot resume it. | HTTP and upgrade boundary tests plus WebKit cookie and refresh checks. | Main | Verified |
| S2 | A quick host refresh keeps control. A second tab can take over once and the old socket cannot act, leave, or pause the room. | Socket tests for both close orders, host grace and takeover. WebKit same-profile second tab. | Main | Verified |
| S3 | Explicit leave releases the seat. A prolonged disconnect hands off the host if peers remain. Empty rooms retain their 60-second recovery window. A fresh mid-round guest gets a fresh board. | Fake-timer room and socket tests with separate browser profiles. | Main | Verified |

## 3. Verified findings

`SocketServer.ts` authenticates rejoining with a connection ID stored in local storage and moves the saved player to a new ID. `Room.ts` currently transfers hosting on disconnect. `RoomUtil.ts` owns 60-second empty-room expiry. `index.ts` serves the built client in production and Vite serves it on port 3000 in development. Follow the typed WebSocket implementation's private snapshot and marked-entry patterns.

## 4. Units

| Unit | Destination | Build map | Required differences | Acceptance checks | Owner |
| --- | --- | --- | --- | --- | --- |
| Session boundary | `xordle-express/src/index.ts`, `src/socket/BrowserSession.ts`, `src/socket/SocketServer.ts`, `xordle-vite/vite.config.js` | Express owns `POST /api/session`. The HTTP upgrade handler validates the same origin and cookie for `/socket`. Vite proxies both paths and preserves the browser Origin. | Signed session cookie and same-origin URLs replace separately configured browser API and socket URLs. | S1 | Main |
| Seat and host | `SocketServer.ts`, `util/Room.ts`, `util/RoomUtil.ts`, `util/XordleRoom.ts`, `util/Player.ts` | Reuse `addUser`, room lookup and private snapshot projection. Associate a browser session with one stable seat and one active socket. Room ownership stays with the seat. | Replace ID migration with socket rebinding. Distinguish disconnect from leave and cancel stale room or host expiry work. | S1–S3 | Main |
| Browser entry | `xordle-common/socketActions.ts`, `xordle-vite/src/util/SocketClient.ts`, `src/App.tsx` | `SESSION_READY` reports whether there is a seat. Payload-free `RECONNECT` uses the current marked-entry path. | Preserve the name preference, drop stored connection IDs, and show when the seat moved to another tab. | S1–S3 | Main |

## 5. Reuse and invention log

Reuse Express cookie serialization, Node crypto, the room registry, and typed entry acknowledgments. The existing transport has no authenticated HTTP session or upgrade gate, so add a small server-only `BrowserSession.ts`. Extend the existing tests to cover takeover ordering, origin checks and expiry.

## 6. Order and dependencies

Prove a session bootstrap and one create/rejoin path, then add leave, host failover, browser handling and regression checks. Start this draft against the typed WebSocket branch, and retarget after prerequisites land.

## 7. Inventory

| Item | Source node or reference | How it changes | Item-specific check |
| --- | --- | --- | --- |
| Bootstrap and upgrade | `index.ts`, `SocketServer.init`, Vite proxy | Same-origin validated HTTP session and WebSocket | Cookie flags, missing and wrong origin, no credential in frames |
| Room entry and close | `CREATE`, `JOIN`, `RECONNECT`, `LEAVE`, socket close | Stable ownership and single writer per seat | Two profiles, two tabs, both close orders, explicit leave |
| Room lifecycle | `Room.addUser`, `Room.removeUser`, `RoomUtil.remove` | Grace and cleanup honor the seat and current room | Expiry, empty return, handoff, round eligibility |

## 7a. Disposition matrix

| Legacy item | Disposition | Owner | Where documented |
| --- | --- | --- | --- |
| Browser connection ID, retry window and ID migration | Replaced by cookie-backed seat resume and stale-connection guards | Server and client | Session and socket tests |
| Room expiry, board privacy and active late join | Preserved | Room and snapshot | Lifecycle and socket tests |
| Old open tabs and in-memory rooms on deployment | Coordinated release with a fresh page load | Release | README |

## 8. Decisions to confirm

| Decision | Recommended default | Needed before | Status |
| --- | --- | --- | --- |
| Host on refresh | Give a disconnected host five seconds after the room has other connected players. Transfer to the earliest connected seat after grace or immediately on explicit leave. A former host can resume as a guest. | Seat behavior | Done |
| Tabs and identity | Newest tab to resume wins. Tell the displaced tab and allow a reload to reclaim. Use independent profiles for separate players. | Browser entry | Done |
| Transport | `POST /api/session` returns 204. Use a process-signed host-only `HttpOnly`, `SameSite=Strict` session cookie with production `Secure` and `Path=/`. Require explicit trusted Origin on both paths. | Session boundary | Done |
| Deployment | Same-origin production with an explicit trusted origin and a local HTTP Vite proxy. Keep one connection and one room record per seat in the current in-memory process. | Cutover | Done |

## 9. Risks and escalation

Room state is process-local. A restart or routing to a different instance can lose the room, consistent with current storage. Check upgrade Origin through the proxy and reject stale sockets before processing commands. Test room expiry cleanup before reusing room codes.

## 10. Checks plan

Main runs `npm test`, both builds, type checks, scoped ESLint and `git diff --check`. Use bundled WebKit with isolated profiles for host refresh, guest late entry and same-profile takeover. Fresh-context reviewer runs review-workflow on the slice diff.

## 11. Slice constraints

One PR, one writer, same private snapshot pattern. Preserve reveal, Chain, attempts, and normal game rules. No account, persistence, scoring, invites or timer work.

## 12. Outputs

Linked plan, server and shared protocol changes, root app entry changes, tests and one draft PR. QA starts at `/` with create, join, refresh and a second tab.
