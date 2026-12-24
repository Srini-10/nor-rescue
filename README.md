# NDR Rescue

A work-in-progress Delhivery non-delivery recovery project. This repository currently contains **backend primitives, not a runnable web product**. No live deployment or evaluator endpoints are available yet.

## Current status

- TMS client: paginated reads, bounded retries, Retry-After and stable caller-provided idempotency keys; optional PostgreSQL dispatcher for shared spacing. Simulated tests only; live sandbox semantics and failure recovery are not verified.
- Write ledger and conversation store: transactional intent registration, leases and explicit uncertain states; STOP cancels pending writes. A row-locked claim primitive checks the current decision and coordinates with STOP; all workers must use it. A dispatch worker, reconciliation and an authenticated boundary are still required.
- Policy: validated reattempt and address shapes, revision-based confirmation, one reminder, handoff and opt-out transitions. Address serviceability must be checked against TMS immediately before a write.
- Conversation helpers: a limited local interpreter, control/date-slot/address parsing and draft English, Hinglish, Hindi and Tamil templates. They are not a general language model or a complete conversation loop. Translations need review.
- Timeline: transactionally stored, paginated transition metadata only; message bodies, action payloads and write outcomes are not recorded there. Tenant authentication and retention controls are still required.
- Evaluator contract seam: injectable, disabled by default, with mocked HTTP tests. It has no listener, authentication or real processing service; it is not a working evaluator endpoint and must not be exposed publicly.
- Missing: runnable HTTP app and functioning evaluator hooks, robust intent extraction and complete flows, ops UI and complete shipment timeline, authentication, PII controls, deployment, gold-set evaluation and end-to-end tests. Do not use with real customers yet.

See [discovery](docs/discovery.md) and [architecture](ARCHITECTURE.md) for scope and proposed design. Proposed architecture is not evidence of implemented features.

## Local checks

Node 24 LTS is the intended runtime, but the checks so far have run on Node 26.7.0 only. PostgreSQL 16 was used for isolated database tests. On 24 Dec 2026, typecheck and 44 tests passed on Node 26.7.0 with mocked TMS and synthetic isolated PostgreSQL data; this is not an end-to-end or live sandbox result. Install the locked npm dependencies from npm with lifecycle scripts disabled, then run:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

`npm test` skips PostgreSQL tests unless `NDR_TEST_SOCKET` points to a specially named isolated test cluster. It never requires a TMS key. The database tests mutate their test database; **do not point them at an existing or production database**. Example on a machine with PostgreSQL tools on PATH:

```sh
TEST_ROOT=$(mktemp -d /tmp/ndr-ledger.XXXXXX)
initdb -D "$TEST_ROOT/data" --auth-local=trust --auth-host=reject --no-locale
pg_ctl -D "$TEST_ROOT/data" -l "$TEST_ROOT/log" -o "-k $TEST_ROOT -p 55439 -c listen_addresses= -c unix_socket_permissions=0700" start
createdb -h "$TEST_ROOT" -p 55439 ndr_ledger_test
for f in server/db/migrations/*.sql; do psql -h "$TEST_ROOT" -p 55439 -d ndr_ledger_test -v ON_ERROR_STOP=1 -f "$f"; done
NDR_TEST_SOCKET="$TEST_ROOT" npm test
pg_ctl -D "$TEST_ROOT/data" stop -m fast
```

Use only synthetic data for these tests. The temporary cluster is not removed by the commands above. The PostgreSQL dispatcher assumes every caller for a TMS key uses the same primary and HMAC secret, no bypass traffic, a session-pinned connection and bounded network calls. Failover, clock, process stalls, key rotation, upstream idempotency and STOP racing an in-flight write need further design and testing before production.

## Security and release

Do not commit credentials or real customer data. Conversation state and write payloads can contain addresses and need access controls, encryption and retention policies. The internal modules do not authenticate users or establish consent. Test logins, environment configuration and release instructions will be added when the app exists.

AI-assisted development has been used for planning and code drafting. Tests and human review remain necessary; maintainers should understand and verify the implementation and keep an accurate usage log before submission.

## Narrow parser diagnostic

`node scripts/eval-reattempt.mjs PATH_TO_JSONL` reads the pilot conversation JSONL locally and prints aggregate counts only. It checks the first customer turn of eligible gold reattempt cases against date offset and slot on a fixed Monday, plus whether other first turns yielded a reattempt. It does not simulate conversations, confirmations, writes, latency, cost, PII handling or the evaluator API.

On the supplied sample file on 24 Dec 2026: 97 eligible reattempt first turns; 89 extracted and matched, 8 unparsed, 0 extracted differently. Of 182 first turns whose gold action was not reattempt, 0 yielded an extraction. This is a narrow diagnostic on a synthetic set, not an end-to-end accuracy or safety claim.

`node scripts/eval-address.mjs PATH_TO_JSONL` is another narrow aggregate-only first-turn diagnostic, supplying the record's city as context. On the same sample: 55 gold address-update first turns, 37 extracted and matched line1/landmark/pincode, 18 unparsed, 0 extracted differently; 224 other first turns, 0 extracted. It does not test city changes, serviceability, customer confirmation or writeback. Both parsers were developed with the supplied sample in view, so these results are not independent validation.
