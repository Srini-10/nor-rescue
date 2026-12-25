# Dellivery NDR Rescue · AccioJob Round 2

## Railway synthetic demonstration

`npm run start:railway` starts the existing operations desk with PostgreSQL
and the local synthetic TMS. The service expects `DATABASE_URL`, the existing
`NDR_DESK_TOKEN` configuration and the platform-provided `PORT`.
It applies the numbered migrations to a dedicated database on startup.

The hosted demo starts a fresh synthetic tenant on each process restart.
Its TMS simulator lives in memory, so it is not a persistent live TMS
integration. The evaluator remains unmounted. The health endpoint is
`/health`. Run one application instance for this demonstration.

**Assessment prototype using synthetic data.** The local app supports a simulator and an explicitly configured official synthetic sandbox. No public deployment or submission has been made. The evaluator is private. Never use real customer data or production TMS keys. See [readiness](docs/readiness.md) for the event deadline discrepancy and remaining submission steps.

## Implemented workflows

- An authenticated evaluator test harness runs the conversation service, including reattempt, address correction, prepaid and return requests. It uses English, Hinglish, Hindi and Tamil templates with limited deterministic parsing. STOP takes priority. A reminder and then a handoff are recorded when idle.
- A coordinated worker claims a confirmed operation after the dispatch gate, sends one POST and reads the simulated shipment back. Missing or mismatched evidence stays uncertain. A later sweep can resolve an uncertain write without submitting it again.
- The local desk has bearer authentication, status and reason filters, masked shipment references, conversation summaries, TMS activity, takeover and queue counts. The desk never mounts the evaluator. Takeover stops automation and records ownership. Only the assigned operator can preview and deliver two localized templates to the simulated inbox. No external messages are sent.

See [architecture and code walkthrough](ARCHITECTURE.md), [discovery](docs/discovery.md) and [release checks](docs/release-checks.md).

## Run without a server

`npm run demo:offline` starts an interactive synthetic session using Node's built-in in-memory SQLite. It requires the existing locked dependencies. There is no network listener, TMS key, messaging provider or paid model. All data disappears on exit. Use fictional inputs only.

Try these lines after the menu appears. Case 3 switches to prepaid after a separate confirmation. The delivery outcome is an independent simulator input. Case 2 exercises takeover, a template reply and STOP.

```text
/case 3
switch to prepaid
yes
/delivered
/metrics
/case 2
/takeover
/clarify
STOP
/review
/quit
```

For a date and slot across separate turns, choose case 1, enter a valid date within three IST calendar days excluding Sunday, then enter a slot and confirm. Use `/due` twice on an idle case to simulate the reminder and handoff. The CLI masks address details. Use the private in-process test harness to verify complete address confirmation text.

## Local checks

Use the locked dependencies already present in the workspace. The target is Node 24 LTS. This pass used Node 26.7.0.

```sh
npm run verify
```

On 24 Dec 2026, typecheck passed and **92 tests passed, 10 PostgreSQL tests skipped** in the restricted workspace. The workflow tests used in-process HTTP, a SQLite test adapter and a simulated TMS. The desk client ran against a DOM test double. No listening port is required. The separate Mac rerun after the pilot changes passed **102 of 102 tests on isolated PostgreSQL with zero skips**, including the migration upgrade, concurrent workers and corrected idle replay. The volume check ingested 2,000 generated incidents twice, checked 67 desk pages and verified one opening, one reminder and one handoff per case with zero upstream writes. It uses no pilot records or external requests.

With local PostgreSQL 16 tools on PATH and permission to use shared memory, run the full database suite with

```sh
npm run test:isolated
```

The script creates a temporary private Unix-socket cluster, applies the migrations, runs the tests and removes that cluster on normal exit. The workflow suite then uses PostgreSQL. Never supply an existing database. This sandbox denied PostgreSQL shared memory, and loopback listening was also denied. The Mac run verified the corrected replay and the new regression test. The running SQLite desk was checked in a browser at desktop and mobile widths. A later SQLite timestamp correction passed automated tests in three time zones. Restart the demo to load this fix. Restarting clears the temporary cases and operator session.

## Local desk demo

On a host that allows loopback, use `npm run desk:offline` for an ephemeral SQLite desk or `npm run demo` for the isolated PostgreSQL version. Both serve only the desk. For multiple accounts the launcher accepts `NDR_DESK_ACCOUNTS` as a JSON array of objects with a unique opaque `id`, a distinct random `token` and a `role` of `viewer` or `operator`. This overrides the single-token setup below. Keep these environment values out of source control.

Use a disposable random desk token of 32–256 printable ASCII characters without spaces. Supply it at the hidden prompt in zsh or bash, then enter the same token in the browser. Do not reuse any existing credential.

```sh
read -rs NDR_DESK_TOKEN
export NDR_DESK_TOKEN
npm run desk:offline
unset NDR_DESK_TOKEN
```

The intended URL is [http://127.0.0.1:4317](http://127.0.0.1:4317). The launcher creates eight synthetic cases through the service, schedules a sweep every 30 seconds and runs only the desk. Stop with Ctrl-C. The demo uses a process-local simulator with no external messaging or upstream fetch. It does not require a TMS credential or model account.

Both desk launchers use the same examples. Shipment ending in **4803** has a verified prepaid change and a separate simulated delivery. For **4807**, the first read omits the receipt. Use **Unverified only** and **Check TMS again** before the first scheduled sweep, or inspect the activity afterwards. The history should show one claim, an uncertain outcome and successful verification. Shipment **4808** is ready for operator takeover.

To try a full conversation in the local browser desk, select **4801**.
Use **Simulate a customer reply** to enter a valid date and slot, then
enter `yes` after the confirmation prompt. The turns are temporary and
clear when you switch cases. This control is unavailable on the sandbox desk.

## Official sandbox inspection

Run `node scripts/inspect-sandbox.mjs --create-synthetic-tenant` only when a fresh sandbox tenant is wanted. Each invocation makes one tenant creation attempt with a random name, keeps the key in memory and uses GET requests to inspect seeded data. It never modifies a shipment. The remote tenant may persist. The report contains selected field types, counts, HTTP status and compatibility flags. A nonzero exit can indicate a schema difference or missing evidence. Check the report before creating another tenant. Run `node scripts/test-inspect-sandbox.mjs` to test the inspector offline.

## Additional checks

- `node scripts/replay.mjs PATH_TO_JSONL` runs synthetic conversations through the authenticated in-memory evaluator. It prints aggregate counts by language and expected action and exits nonzero for unresolved, unsupported, erroneous or mismatching cases. Without an argument it reads `.cache/pilot/sample_conversations.jsonl`. Keep the pilot README in that ignored directory too.
- `node scripts/check-sandbox.mjs` is a separate GET-only diagnostic for an authorized synthetic sandbox with no concurrent traffic. It expects `NDR_SYNTHETIC_KEY`, `NDR_SYNTHETIC_AWB` and `NDR_SYNTHETIC_PIN` in the local environment. It prints compatibility flags only. Exit codes are 0 for matching shapes with observed receipts, 1 for unavailable reads or configuration, 2 for incompatible or ambiguous data and 3 for an otherwise compatible response with no receipt examples. Even exit 0 does not validate write semantics. No secrets belong in chat or source control. This check has only run against a mock.
- The demo polls synthetic open NDR pages independently of the deadline and writeback jobs. Concurrent pollers create one opening per incident. Repeat incidents require a resolved previous case, distinct stable incident identifiers and increasing creation times. Missing identity evidence prevents reopening. STOP on a previous conversation applies to the current shipment case.

## Pilot development replay

On 24 Dec 2026 the 300 supplied synthetic conversations produced **285 local matches (95%)**, 15 unresolved STOP acknowledgment differences, zero incorrect simulated writes, zero unsupported cases and zero execution errors. The replay exits 1 while those differences remain. The app opts out immediately and stays silent. The sample expects one acknowledgment. This is a development result using a simulated serviceability rule and local message templates. See [release checks](docs/release-checks.md) for assumptions.

Run `node scripts/check-confirmation.mjs` with the same ignored input to test the 209 normal actions with their final confirmation omitted, replaced by a negative answer or replaced by STOP followed by yes. The first two variants must yield no receipts. The last must yield one opt-out per case and no replies from STOP onward.

## Release limits

The simulator defines its own receipt format. Official synthetic sandbox reads and action checks have been exercised, but ordinary write attribution is unavailable from the observed timeline. Those writes remain under review. See [evaluation report](docs/evaluation-report.md). No independent gold-set score, real contact coverage, RTO reduction, delivery success, latency or cost has been measured. The service encrypts address proposals and ledger payloads. City, shipment references, other action data and the synthetic TMS remain outside this protection. Demo credentials and encryption keys are temporary. Production identity, key management, comprehensive retention, consent and audit review remain open.

## Narrow parser diagnostic

`node scripts/eval-reattempt.mjs PATH_TO_JSONL` reads the pilot conversation JSONL locally and prints aggregate counts only. It checks the first customer turn of eligible gold reattempt cases against date offset and slot on a fixed Monday, plus whether other first turns yielded a reattempt. It does not simulate conversations, confirmations, writes, latency, cost, PII handling or the evaluator API.

On the supplied sample file on 24 Dec 2026: 97 eligible reattempt first turns; 97 extracted and matched, 0 unparsed, 0 extracted differently. Of 182 first turns whose gold action was not reattempt, 0 yielded an extraction. This is a narrow diagnostic on a synthetic set, not an end-to-end accuracy or safety claim.

`node scripts/eval-address.mjs PATH_TO_JSONL` is another narrow aggregate-only first-turn diagnostic, supplying the record's city as context. On the same sample: 55 gold address-update first turns, 44 extracted and matched line1/landmark/pincode, 11 incomplete pincodes, 0 extracted differently; 224 other first turns, 0 extracted. It does not test city changes, serviceability, customer confirmation or writeback. Both parsers were developed with the supplied sample in view, so these results are not independent validation.

## Synthetic sandbox integration verification

The application supports an explicit `contract: 'sandbox'` configuration in
`createRescue`. The default remains the offline simulator. The sandbox adapter
maps the nested NDR feed, checks the shipment opt-out flag before opening a
case, and uses English when the preferred language is absent. It does not
invent an NDR creation timestamp from the last attempt time.

Two standalone checks require an explicit flag and create a fresh synthetic
tenant. They make actual sandbox writes and leave that tenant behind. Run
them only when another synthetic verification is wanted.

```sh
node scripts/verify-sandbox-actions.mjs --create-synthetic-tenant-and-test
node scripts/check-sandbox-workflow.mjs --create-synthetic-tenant-and-test
```

The first checks the five action endpoints and deliberately repeats a
verified reattempt to test deduplication. The second exercises a confirmed
prepaid request and STOP through the conversation service. Reports contain
no credentials and are saved in `.cache/`. These checks do not establish
production readiness. The normal sandbox timeline does not expose an
operation key, so normal writes remain under review when attribution cannot
be established. The offline desk remains available for reproducible simulation.


### Local sandbox desk

The sandbox desk opens up to eight synthetic cases and serves the local
operations UI on port 4318. It uses an ephemeral SQLite store and local
inbox. It does not send customer messages. It runs deadline, writeback,
retention and outcome jobs. Full-feed polling is available in the service
but is intentionally excluded from this bounded demo launcher.

With a disposable desk token already set privately and an authorized
synthetic sandbox key in the environment, run

```sh
node scripts/desk-sandbox.mjs --synthetic-only
```

To create a fresh synthetic tenant instead, add
`--create-synthetic-tenant`. This creates a persistent remote tenant.
The key stays in the process. The launcher does not print it.

## Submission preparation

- [Demo walkthrough](docs/demo-walkthrough.md)
- [Evaluation report](docs/evaluation-report.md)
- [Readiness checklist](docs/readiness.md)
- [Verification evidence](docs/release-checks.md)

### Readback observations

The sandbox desk reports whether visible state matches a requested action.
A match does not establish operation attribution, so ordinary writes stay
under review. The explicit synthetic lost-response check is available with

```sh
node scripts/check-sandbox-lost-response.mjs --create-synthetic-tenant-and-test
```

This creates a fresh synthetic tenant and performs one prepaid write.

- [Submission summary](docs/submission-summary.md)
- [TMS contract questions](docs/tms-contract-questions.md)

For a local browser verification window, the offline desk accepts
`NDR_DEMO_SWEEP_MS` in milliseconds. Its default is 30000. A longer
interval leaves the seeded unverified case available for manual
reconciliation before the scheduled sweep.
- [Three-line submission description](docs/three-line-description.md)
