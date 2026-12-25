# Dellivery NDR Rescue · Round 2

## Demonstration

The application ingests synthetic NDRs, supports English, Hinglish, Hindi
and Tamil conversations, validates proposed actions and requests
confirmation. The desk provides a queue, case history, takeover and
readback. STOP suppresses further replies.

See [demo walkthrough](demo-walkthrough.md) for the local demonstration,
[architecture](../ARCHITECTURE.md) for the implementation and
[evaluation report](evaluation-report.md) for results.

## Evidence

The latest isolated PostgreSQL run passed 107 tests with zero skips.
The simulated volume check covered 2,000 incidents. The supplied
development set matched 285 of 300 conversations with zero wrong simulated
writes. The remaining 15 cases concern STOP acknowledgment, which
conflicts with the client instruction to send no further messages.

The official synthetic sandbox was exercised for all five action types.
A client-side dropped response experiment sent one prepaid POST. Readback
showed matching state and the operation remained under review because
attribution was unavailable. Two independent in-process operator sessions
competed for one case and only one takeover succeeded.

## Limitations

The development set is not independent validation. No production contact
coverage, RTO reduction, reattempt success, delivery latency or cost has
been established. The observed sandbox responses did not expose operation-specific
readback evidence. Two signed-in browser tabs showed shared takeover
updates. A before-sweep manual reconciliation click remains unverified
in the browser because the sweep completed first. The user also
completed the offline prepaid, takeover and STOP walkthroughs. See [readiness](readiness.md) and
[TMS questions](tms-contract-questions.md).

## Reproduction

Run `npm run verify` and `npm run test:isolated` on the local host.
Run `npm run replay` with the ignored pilot file available. The replay
exits 1 for the documented STOP scoring difference. The sandbox checks
create persistent synthetic tenants and require an explicit flag.

This summary is prepared locally. Nothing has been submitted.
