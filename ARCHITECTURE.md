# Dellivery NDR Rescue architecture and code walkthrough

## Local execution

The terminal and SQLite desk entry point is [offline.mjs](scripts/offline.mjs). It runs against a serialized in-memory adapter. The isolated PostgreSQL entry point is [demo.ts](server/src/demo.ts). It checks the temporary database identity and socket configuration, seeds eight fictitious cases, schedules a sweep and binds the Express desk to loopback. It supplies [a synthetic TMS](server/src/synthetic/tms.ts) that owns independent shipment records and receipts. No evaluator routes are mounted on the demo. The desk uses ordinary HTML, CSS and JavaScript so it runs with the dependencies already in the repository.

The [evaluator factory](server/src/http/eval-app.ts) is used in tests through an in-memory HTTP connection. Both explicit enablement and a separate bearer credential are required. A missing flag or token leaves all routes at 404. The service binds one tenant and TMS key at construction. The start request must match that key. A conversation UUID alone grants no access.

The private contract is POST /api/eval/conversations with `{awb,tms_api_key}` returning `{conversation_id,messages:[{text}]}`, then POST /api/eval/conversations/{id}/messages with `{text}` returning `{messages:[{text}]}`. A turn waits for its dispatch attempt and verification or returns a pending-review response. STOP always returns an empty message list on a processed turn. There is no listener for these routes.

## How a turn becomes a write

1. [rescue.ts](server/src/rescue.ts) loads exactly one matching open NDR with an explicit negative opt-out flag. The store creates one active conversation per tenant and AWB, records the opening and sets a reminder deadline.
2. The local interpreter proposes structured fields. [decision.ts](server/src/ndr/decision.ts) validates calendar dates in IST and other action fields. A proposal increments the revision. Recording the confirmation prompt marks that revision as offered. A bare yes can only confirm the currently offered revision. The text-only contract cannot identify a delayed yes intended for an earlier prompt.
3. [conversation-store.ts](server/src/db/conversation-store.ts) rechecks status and revision under a row lock after any external lookup. A confirmed action, stable idempotency key and audit metadata commit together. A changed proposal, takeover or STOP invalidates stale work. A negative answer clears the proposal. Unclear corrections go to review.
4. [writeback.ts](server/src/tms/writeback.ts) rechecks that the NDR remains open, opted in and consistent in incident ID, reason and city. Address serviceability must match the exact pincode at confirmation and again before dispatch. The worker blocks a normal write if the final checks are over ten seconds old or the delivery date has expired. This freshness limit is a local assumption. A TMS change between the check and the POST remains possible.
5. [TmsClient.dispatchOnce](server/src/tms/client.ts) enters the gate before invoking the row-locked claim. Only the matching tenant, conversation, revision, action and payload can obtain the pending lease. The worker sends the stored body and idempotency key once. It does not use the older auto-retrying POST helpers. GET retries remain bounded.
6. The worker reads the shipment back even after a transport error. The simulator must supply the same AWB and exactly one receipt matching key, action and payload. For a normal write, the shipment incident must match the stored incident, including absence on both sides for older synthetic fixtures. An opt-out covers the shipment across incidents. An applied receipt resolves a normal action. A rejected receipt hands it off. Ambiguity leaves the write uncertain. Settlement checks the lease and updates the ledger and conversation in one transaction. A sweep converts expired leases to uncertain, reads uncertain writes again and attempts pending work. It never blindly replays an uncertain POST.

STOP commits local suppression and cancellation of pending normal writes first. It queues a separate opt-out even if the NDR is closed. STOP cannot retract an already claimed request. A late receipt can settle that operation without reversing the opt-out. An unverified TMS opt-out remains visible on the desk even though local replies have stopped.

Conversation mutations take a PostgreSQL `FOR NO KEY UPDATE` lock because the row identity is immutable. This serializes competing changes while allowing the ledger trigger to check the activity foreign key during lease recovery. The shipment head and pending ledger claim still use `FOR UPDATE`. The two-session test for this lock interaction requires PostgreSQL.

When an address contains a five-digit pincode, the service discards that number and encrypts the remaining fields under a draft-specific authenticated context. A single corrected six-digit reply restores those fields for a new proposal. The draft cannot authorize a write. The customer must confirm the complete proposal, and both serviceability checks still apply. STOP, handoff, replacement and ambiguous corrections discard the draft.

## Operations and privacy

[Migration 005](server/db/migrations/005_rescue.sql) adds reason, language, city, reminder timing and ownership. A trigger records ledger state changes including cancellation and lease expiry. The activity table accepts classified event types and action names. The service does not store raw customer messages or send text to a model. The authenticated confirmation can contain the customer's address.

[The desk API](server/src/http/desk.ts) derives the tenant from server configuration. It exposes the last four characters of longer AWBs, summaries of the latest 100 activity records and no write payloads. The browser uses text nodes, keeps its bearer token in memory and refreshes every 15 seconds. Takeover uses a POST and a row lock. Only open, confirming and handed-off cases are eligible. A takeover cannot cancel an authorized write. STOP remains available.

Both launchers use [seedDesk](server/src/synthetic/desk.ts). One fixture omits a receipt on the first shipment read so the desk can exercise read-only reconciliation. The desk shows a separately imported delivery outcome. Refresh tracks keyboard focus by case ID as rows move. A failed refresh discards the draft and a 401 clears the session and displayed case data.

Queue counts cover the configured tenant across all filters. Awaiting operator counts unowned handoffs. Unverified writes counts uncertain ledger rows, potentially more than one per shipment. Resolved counts conversations with verified outcomes, including returns. These metrics cannot measure delivery success.

The local simulator optionally accepts customer turns from the desk and
passes them through the same conversation service. The browser displays
these turns temporarily. The sandbox desk does not enable this control.

The demo records a reminder after 15 idle minutes and a handoff after a further 15 minutes. These timings are provisional. Messages are prepared locally. Delivery, acknowledgment and durable outbound retries require a channel and an outbox.

## Synthetic sandbox integration boundaries

The sandbox adapter maps observed nested NDR and shipment fields. The simulator's `receipts` format is not a sandbox guarantee. The observed sandbox timeline does not identify individual operations, so normal writes remain uncertain for operator review. Idempotency retention and operation-specific readback still require clarification.

The simulator bypasses rate spacing. Real callers sharing a key must all use the same PostgreSQL dispatcher, primary and HMAC secret. Use a separate session-pinned pool for dispatch so waiting advisory locks cannot exhaust the pool needed by the claim callback. Test process stalls, clock changes, database loss, failover and rate limits with the integrated worker. Review inbound replay protection and per-principal rate limits before any external exposure.

## Discovery and operator drafts

The [scheduler](server/src/scheduler.ts) starts discovery, deadline processing, address retirement, writeback and outcome checks independently every 30 seconds. A running job skips its next start in the same process. Shutdown waits for active jobs. A slow upstream request can still occupy a shared dispatcher or database connection.

Deadline processing fixes the cutoff once and walks all eligible IDs in pages of 100. Each transaction rechecks eligibility. Writeback recovers expired leases first and scans up to ten pending opt-outs, ten other pending operations and five uncertain operations in that order. Each group has its own rotating in-memory cursor. A failed row is reported after the pass so it cannot prevent another row from running. These batch sizes are demo settings. They give no throughput guarantee against a rate-limited service.

The synthetic demo calls `poll()` for discovery. Each page is validated before opening a case. The same insert and greeting transaction handles both explicit starts and discovery. A locked shipment head serializes creation with STOP. Only a resolved case with a known incident ID and timestamp can be succeeded by a distinct newer incident. Old conversation IDs still route STOP to the active case. The poller counts duplicates and skipped records. It does not infer a new incident from a changed reason.

The operator draft route locks the conversation and requires operator ownership and handoff status. It accepts only predefined template identifiers. It records preparation metadata and returns the localized preview. STOP wins over future draft requests. An additional operator request inserts a previewed template into the local inbox exactly once. No external messages are sent.

## Address lifecycle

[AddressVault](server/src/db/privacy.ts) uses Node AES-256-GCM with a fresh nonce. The authenticated context includes the tenant, shipment and decision revision. Confirmation stores one encrypted payload in both state and ledger so a claim can compare it under lock. The worker decrypts only for validation, the outbound request and receipt comparison. The service also decrypts active proposals for customer-facing turns. STOP bypasses decryption. Sweeps clear settled address payloads after 24 hours, a demo assumption. Pending and uncertain payloads remain for reconciliation. This does not erase backups, shipment IDs, city or simulator records.

The service accepts an injected 32-byte address key. Disposable demos generate a fresh key. A persistent deployment must supply a shared key across restarts and workers and establish a managed rotation procedure before retaining data. Older plaintext address records require a migration before reuse. The internal low-level store without a vault is used by primitive tests and desk metadata operations only.

## Operations and measurements

[Migration 006](server/db/migrations/006_operations.sql) introduces shipment heads, incident constraints, owner identity, the local template inbox and reporting fields. Server-selected accounts separate read-only access from takeover and replies. The manual verification action checks only uncertain operations and cannot dispatch a POST upstream.

[The pilot report](server/src/metrics.ts) uses the last 28 days of known incident creation times. First contact is a committed local opening. Coverage counts contacts up to and including 30 minutes divided by all dated cases. Median contact and resolution times use available nonnegative durations. Resolution is verified TMS acceptance. RTO divides terminal returns by known terminal outcomes. Reattempt success uses delivered cases among verified reattempts with terminal outcomes. Cost divides all case costs by delivered cases only when every cost is available. Missing denominators remain unavailable. These figures are simulator diagnostics. Actual channel acknowledgment, deduplicated shipment economics and a real reporting cohort still require review.

## Sandbox contract

The explicit sandbox mode in [report.ts](server/src/tms/report.ts) maps
`ndr_id` to incident identity, `reason_code` to the internal reason,
`customer.preferred_language` to the language and `address.city` to the city.
A missing language defaults to English. The feed is open by query; a single
NDR must also have open status. The shipment read supplies the opt-out
flag. The sandbox does not expose a creation timestamp in the observed NDR
row, so creation-based measurements remain unavailable for these cases.

The observed shipment timeline has `event`, `at` and `detail`. It does
not include the idempotency key or incident identifier. The writeback
worker can verify the shipment-wide positive opt-out flag. It keeps
ordinary writes uncertain without operation-specific proof. A successful
HTTP response or a matching status alone cannot establish attribution.
The service can run with an injected sandbox transport and dispatcher;
the offline desk launchers use the simulator. The separate sandbox desk launcher uses a bounded set of real synthetic sandbox records.

The live checks use separate synthetic tenants and keep keys in memory.
A controlled repeat of a reattempt after a successful response and
matching state produced an unchanged timeline. This is one observed
case and does not establish the retention period or behavior after a lost
response. Normal application writes are sent once and reconciled by reads.

Manual sandbox reconciliation also classifies the visible shipment state
as matching, different or unavailable. Only aggregate counts are returned
to the desk. The classification does not settle a normal write.
