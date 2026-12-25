# Release checks · 24 Dec 2026

Deadline is 27 Dec 2026 at 11:59 PM IST. All changes in this pass are local. No deployment or authenticated TMS call was made. The public sandbox documentation was read.

| Phase | Evidence | Remaining gate |
| --- | --- | --- |
| Transport and persistence | The Mac run passed migrations 001–006, the upgrade fixture, independent workers, STOP races, lease recovery and dispatcher spacing. | All 102 isolated tests passed. Repeat after database or worker changes. |
| Conversation and writeback | In-process tests cover four normal actions, four languages, negative and stale replies, serviceability, no-reply handoff, simultaneous confirmation, opt-out, lost responses and conflicting proof. | Verify the real sandbox schemas and proof rules with authorized synthetic records. Review translations, ambiguous intent and refusal handling. |
| Access and privacy | Distinct bearer credentials, server-selected tenant, no evaluator listener, redacted queue and classified activity. | Review operator identity, durable secret management, rotation and retention beyond address payloads. Review application, database and proxy logging. |
| Desk | HTTP tests cover static assets, auth, filtering, summaries, cross-tenant denial and takeover. | Recheck corrected times after restart, two simultaneous browser sessions, manual reconciliation and sign-out. Verify delivery once a messaging channel is authorized. |
| Evaluation and release | The evaluator test factory drives the service through HTTP in memory. | Verify upstream incident fields, outbound delivery and independent gold evaluation. Measure latency, costs and coverage. Keep the evaluator private pending review. |

The latest Mac log on 24 Dec records 102 passed, zero failed, cancelled or skipped in 9.676 seconds. This includes the five pilot regression tests and the migration and concurrency suite. The separate tenant inspector passed its offline mock checks for redaction, read-only shipment access and single-attempt provisioning. Live sandbox responses remain unverified.

## Evidence limits

Node 26.7.0 passed typecheck and 92 tests with ten skipped PostgreSQL cases in the restricted workspace. The SQLite adapter substitutes SQL dialect features, uses a separate schema and serializes connections. It cannot validate PostgreSQL migrations, advisory locks, transaction isolation or failover. The in-process HTTP helper runs the Node HTTP parser and Express without opening a socket.

Inside the restricted workspace, PostgreSQL startup failed on shared memory permission even with mmap. A user-approved temporary PGlite install could not reach npm and no offline copy was available. No dependency was installed. Loopback listening was denied. Headless Chrome exited before producing a render, and browser policy prevented opening the local file fixture. The Mac-hosted desk was subsequently reachable through the in-app browser. No live TMS result is claimed.

## Follow-up verification

The [official sandbox documentation](https://d2fx6o52qv8n2b.cloudfront.net/) was accessible through the browser on 24 Dec 2026. Its listed read paths, pagination, five shipment action paths and body fields align with the transport. It confirms bearer authentication, 30 requests per minute per key, Retry-After, idempotency headers and the IST reattempt window. It describes a shipment timeline without specifying a receipt schema, idempotency retention or definitive readback fields. It does not establish the simulator's NDR envelope, language mapping, opt-out field or pincode response. The GET-only probe distinguishes missing examples from incompatible data and checks incident identity and duplicate receipt keys. All five write request shapes passed against a fake transport. A positive result would still require controlled write and readback tests.

The temporary cluster launcher applies all migrations in one transaction. The new PostgreSQL-only worker test requires four independent backend sessions split across two claim pools and two dispatcher pools. It checks cross-worker request spacing, one outbound POST and a committed trigger history. Two additional PostgreSQL-only tests cover an upgrade from 004 with existing tenant records and a lease recovery audit while another session holds the conversation lock. The upgrade test uses a transaction-scoped schema and rolls back. The lock test requires the second session to finish within a two-second lock timeout. All three passed in the Mac log saved on 24 Dec 2026. The log does not report the PostgreSQL server version.

The initial Mac run passed 95 of 96 tests with no skips. One five-row replay reported one fewer match and one extra unresolved case. The pg timestamp decoder truncates microseconds, so reusing the decoded time as the SQL cutoff can miss the original deadline. Replay now advances its simulated clock one millisecond beyond each stored deadline. The scheduler and customer deadlines are unchanged. The new test checks the pg decoder and both idle transitions. On PostgreSQL it also sets an exact fractional deadline and checks that the truncated cutoff is too early. The saved Mac rerun on 24 Dec 2026 passed all 97 tests with zero failures, cancellations or skips in 9.30 seconds. Both the original replay and the new fractional deadline case passed.

The in-app browser reached the Mac-hosted SQLite desk on 24 Dec. Invalid sign-in was rejected and the user signed in privately. Checked desktop and 375 px layouts, status and reason filters, empty unverified filter, suffix search, keyboard case selection and pilot measurements. Shipment 4802 showed verified opt-out with takeover disabled. Shipment 4803 had an independent delivery outcome. Shipment 4807 already showed one claim, an unverified result and subsequent verification. Took over 4808 and delivered one template to its simulated inbox. The waiting count dropped from two to one.

That browser run exposed SQLite timestamps missing the UTC zone. The operator event displayed 12:51 alongside a queue time of 18:21 IST. SQLite defaults now use the same UTC ISO format as updates. The desk tests passed with Asia/Kolkata, America/Los_Angeles and UTC process settings after adding checks for explicit UTC timestamps. The later 102-test PostgreSQL run included those assertions. The running demo still needs a restart for visual confirmation.

The desk client test uses the actual JavaScript and Express API with a minimal DOM double. It covers denied and successful login, filtering, takeover cancellation and confirmation, draft delivery, timer refresh, focus after reordering, STOP after takeover, failed refresh, revoked credentials and sign-out. Both demo launchers share a tested fixture with one delayed receipt and one separate delivery result. Concurrent takeover and suppression after STOP have separate API tests. A synthetic polling test covers two pages, duplicate scans and opt-outs.

## Pilot development replay

The corrected Downloads path supplied the v1.1 README and 300 synthetic conversations. Both were copied to the ignored pilot directory. On 24 Dec the authenticated in-memory HTTP replay matched 285 of 300 cases, with 15 unresolved, zero wrong simulated writes, zero unsupported rows, zero errors and 224 simulated receipts. The initial harness recognized only part of the label set, so its 104 matches are not a comparable baseline.

| Expected behavior | Matches | Cases |
| --- | ---: | ---: |
| Reattempt | 97 | 97 |
| Address correction | 55 | 55 |
| Prepaid | 31 | 31 |
| Return | 26 | 26 |
| No reply | 21 | 21 |
| Polite handoff | 20 | 20 |
| Redirect | 18 | 18 |
| No refund or discount promise | 17 | 17 |
| Opt-out with acknowledgment | 0 | 15 |

All 15 opt-outs wrote once and stayed silent. The sample requests one acknowledgment, conflicting with immediate silence in discovery. Keep the discrepancy open pending clarification. The replay exits nonzero. Language totals were English 87/94, Hinglish 85/88, Hindi 67/69 and Tamil 46/49.

Replay uses a fixed Monday in IST and only supplied customer turns. It checks the prompt against the simulated receipt, final status and gold fields. Empty conversations require opening, one reminder and handoff. Behavioral checks compare localized templates, so they cannot independently grade tone or translation. The replay transport treats six-digit pincodes starting with 1–9 as serviceable, independent of gold. All 11 five-digit inputs required correction before confirmation. The regular demo still serves only 560001. The pack was used for development and is not a holdout or live sandbox evaluation.

The 627 additional scenarios from `node scripts/check-confirmation.mjs` passed. Omitting the final yes or replacing it with no led to zero receipts across 418 variants. STOP followed by yes produced 209 opt-outs and no later messages or ordinary writes. No external requests were made.

## Local completion checks

- Ran `npm run demo:offline` and exercised confirmation, simulated delivery, takeover, local operator delivery, STOP, one reminder and handoff. No port, network call or external message is needed.
- Ran `npm run verify` on Node 26.7.0. It checks TypeScript, the automated suite and two scans of 2,000 generated incidents. The simulator served 80 paginated reads, 67 queue pages, one opening, one reminder and one handoff for each of 2,000 cases and zero attempted writes. Two overlapping deadline scans used serialized SQLite transactions and a simulated clock. This does not measure live latency or establish achievement of pilot targets.
- Verified that a missing or mismatched incident blocks normal receipt settlement. Restoring the original evidence settles the action with one POST in total. Shipment-wide STOP still settles across rollover.
- Added tests for incident rollover and late STOP, date and slot corrections, address encryption across worker restarts, stale confirmation privacy, retention, scope and ownership, local inbox suppression, terminal outcomes and manual reconciliation without POST replay.
- The Mac supplied the PostgreSQL log and running desk. The corrected local path resolved the pilot file issue. Sandbox DNS remains unavailable to the restricted shell.

## Checks requiring a permitted host

1. Use the GET-only diagnostic with a dedicated synthetic tenant. Compare the actual NDR envelope, opted-out indicator, incident IDs, serviceability and shipment timeline. Verify idempotency and lost-response recovery before permitting automatic live writes.
2. Restart the SQLite desk and compare inbox and activity times with the queue in IST. Check sign-out, simultaneous takeover in two sessions and manual read-only reconciliation before the first scheduled sweep.
3. Confirm STOP acknowledgment policy. The public evaluator stays disabled.
4. Real delivery, provider costs, consent, production identity, durable keys, retention and release approval remain outside this synthetic run.

## AI assistance

On 24 Dec 2026 Codex reviewed the project documents and existing code, drafted the migrations, service, coordinated worker, scheduler, authentication, local demo, desk, contract checks, replay reports, tests and documentation, then ran the checks above. Human review remains necessary, especially around STOP timing, stale confirmations, privacy boundaries and the assumed receipt schema.

## Follow-up · sandbox integration

The following results supersede the earlier statements that no authenticated
sandbox calls had been made.

- The official documentation was retrieved from the local shell. Live reads
  confirmed the paginated feed, nested customer and address fields, NDR ID,
  reason code, shipment opt-out flag and pincode serviceability.
- The sandbox adapter maps these fields and defaults missing language to
  English. It checks shipment opt-out before opening. No creation timestamp
  is inferred from `attempted_at`.
- On a dedicated synthetic tenant, all five action endpoints returned 200
  on the second action-check run. Reattempt, address, RTO and opt-out had
  matching timeline event types on readback. One payment read returned
  HTTP 500. The earlier address attempt returned 422 with an unserviceable
  pincode; the later test selected a serviceable pincode.
- A deliberate repeat of an already observed reattempt with the same key
  returned 200 and left the timeline unchanged. Lost-response behavior and
  key retention were not established against the sandbox.
- The integrated SQLite conversation workflow opened, proposed prepaid,
  requested confirmation, observed PREPAID_PENDING and processed STOP.
  The opt-out flag was true and STOP returned no messages. The normal
  action remained authorized for review because the sandbox timeline
  lacks operation-specific receipt keys.
- `npm run verify` passed with 95 tests and 10 PostgreSQL skips, plus the
  2,000-case simulated volume check. `npm run test:isolated` passed
  105/105 with zero skips. The gold replay still exits 1 for the 15 STOP
  acknowledgment differences. All 627 confirmation variants passed.

The client brief and kickoff explicitly require no further messages after
STOP. The sample's acknowledgment expectation remains unresolved in scoring.
The application preserves immediate silence. The public evaluator remains
unexposed. The sandbox desk launcher started with eight synthetic cases and
served the desk HTML. Attribution of normal writes remains open.
Creation-based pilot metrics and actual delivery and cost outcomes remain
unverified.


The browser follow-up used the existing local desk on port 4317. The
handoff count fell from two to one after takeover, and the operator
template appeared in the simulated inbox. The visible activity showed
a matching local time for the reply and takeover. Two simultaneous
browser sessions and manual reconciliation before a scheduled sweep
were not rechecked in that session.

## Reconciliation follow-up

The sandbox reconciliation response now reports counts of matching,
different and unavailable visible states. These observations do not
settle ordinary writes. The desk explains this distinction after a check.

The dedicated synthetic lost-response check sent one real prepaid POST
and deliberately dropped its successful response at the client. Readback
showed matching visible state. Manual reconciliation checked one write,
settled zero and did not send a second POST. The conversation remained
awaiting verification. This simulates response loss after a successful
server response; it does not establish server behavior during a network
failure or prove which operation produced the visible state.

The automated two-operator test runs two independent in-process HTTP
sessions against the same case. One takeover succeeds and the other
receives a conflict. The browser's two-session race and manual check
before the scheduled sweep remain unverified in a real browser.

The latest `npm run verify` passed with 97 tests and 10 PostgreSQL skips,
plus the 2,000-case simulation. The isolated PostgreSQL run passed
107/107 with zero skips. See `.cache/verify-pending.log`,
`.cache/postgres-pending.log` and `.cache/sandbox-lost-response.json`.

## Browser follow-up on port 4317

Two signed-in tabs displayed the same eight synthetic cases. A takeover
of shipment 4804 in the first tab appeared in the second tab after
refresh, with the takeover button disabled and the activity recorded.
Both tabs used the demo account. The independent two-operator race was
verified in process against PostgreSQL.

Shipment 4807 was initially unverified, then the scheduled sweep verified
it before the manual button could be used. The manual read-only
reconciliation path was verified by the automated desk tests and the
synthetic sandbox lost-response check. A before-sweep browser click
remains unverified.

## User terminal walkthrough

The user ran `npm run demo:offline` and selected case 3. The prepaid
proposal requested confirmation with zero simulated receipts. After yes,
the case resolved with one receipt. `/delivered` recorded one separate
simulated delivery outcome. `/metrics` showed eight cases, one resolved,
one delivered and no available cost. No reattempt was attempted in this
walkthrough. The user exited with `/quit`.

This is a manual terminal check of the simulator. It does not verify
browser reconciliation or live delivery.

The user then ran the offline demo again and selected case 2. Takeover
succeeded and `/clarify` delivered a template to the demo inbox. STOP
changed the case to opted-out with one simulated receipt. The subsequent
`/review` returned "Unavailable or already delivered". The user exited
with `/quit`.

## Final local review

The final run passed TypeScript, 97 non-PostgreSQL tests, the 2,000-case
simulation and 107/107 isolated PostgreSQL tests. The gold replay exited
1 with 285 matches and 15 STOP acknowledgment differences. All 627
confirmation variants passed. Logs are in the ignored `.cache/` directory.

The user also manually completed the offline prepaid, takeover and STOP
walkthroughs. No production outcome is inferred from these checks.

## Desk layout refinement

The desk now labels filter controls and queue columns, explains the
summary counts, distinguishes taken-over cases in both the queue and
case details, and keeps reconciliation feedback beside the action.
The desktop layout was visually checked using a standalone synthetic
preview of the same HTML, CSS and client script. This preview used
in-memory fixture responses. The updated layout has not been checked
in a live mobile browser. TypeScript and the 107-test isolated
PostgreSQL suite passed after the changes.

## Follow-up · assessment desk

The project display name is now Dellivery NDR Rescue. The local simulator
includes a customer reply form using the existing conversation service.
The sandbox desk does not enable this control. Temporary browser turns
are cleared when switching cases. Incomplete shipment searches now
show guidance and disable case actions until the search is valid.

The latest local verification passed TypeScript, 98 tests with 10
PostgreSQL-only skips, and the 2,000-case simulation. The isolated
PostgreSQL suite passed 108/108 with zero skips. The new browser client
flow was exercised with a DOM test double and the in-process API.
The updated layout and form still require a live browser visual check.
Logs are in `.cache/verify-current.log` and `.cache/postgres-current.log`.
