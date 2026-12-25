# Evaluation report

## Supplied development conversations

The 300 supplied synthetic conversations were replayed through the
in-process evaluator using simulated TMS responses and serviceability.
The development set informed implementation and is not an independent
holdout.

| Behavior | Matched | Total |
| --- | ---: | ---: |
| Reattempt | 97 | 97 |
| Address correction | 55 | 55 |
| Prepaid | 31 | 31 |
| Return to origin | 26 | 26 |
| No reply | 21 | 21 |
| Polite handoff | 20 | 20 |
| Off-topic redirection | 18 | 18 |
| No refund or discount promise | 17 | 17 |
| STOP acknowledgment | 0 | 15 |
| Total | 285 | 300 |

The local match rate is 95%. The replay reported zero wrong simulated
writes, zero unsupported cases, zero execution errors and 224 simulated
receipts. Language matches were English 87/94, Hinglish 85/88, Hindi 67/69
and Tamil 46/49.

All 15 STOP cases recorded opt-out and stayed silent. The gold sample
expects an acknowledgment. The client brief and kickoff say customers
who say STOP must receive no further messages. The implementation follows
that instruction. The replay retains the original scoring and exits 1.

## Confirmation and volume

The confirmation check covered 209 normal cases in each of three
variants. Omitted and negative confirmations produced zero writes.
STOP followed by yes produced 209 opt-outs and no subsequent messages.

The simulated volume check scanned 2,000 incidents twice with 80 paginated
reads and 67 desk pages. It recorded 2,000 openings, reminders and
handoffs, with no duplicate openings or unintended writes. This does not
measure live throughput or contact coverage.

## Official synthetic sandbox

All five action endpoints returned 200 in the second action check.
Reattempt, address, RTO and opt-out timeline events were observed.
A repeated, independently observed reattempt using the same key left the
timeline unchanged. One payment read returned 500. A separate integrated
conversation observed PREPAID_PENDING and successful STOP suppression.

The sandbox timeline did not expose operation-specific keys. Normal writes
therefore remain under review when attribution cannot be established.
Lost-response recovery and idempotency retention were not established
against the live sandbox. The simulator tests those scenarios separately.

## Reproduction

Run `npm run verify`, `npm run test:isolated`, `npm run replay` and
`node scripts/check-confirmation.mjs`. The replay uses the ignored pilot
file and intentionally exits nonzero for the STOP differences. The latest
local logs are in `.cache/`. See the README before running any sandbox
checks because they create persistent synthetic tenants.

The additional synthetic lost-response check deliberately dropped a
successful prepaid response at the client. One POST was sent. Manual
readback found matching visible state and settled zero writes because
operation attribution was unavailable. The check does not establish
server behavior during an actual network failure.
