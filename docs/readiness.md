# Round 2 readiness checklist

## Verified locally

- [x] Existing application and local changes preserved.
- [x] Four-language conversation paths, confirmation and STOP handling.
- [x] TypeScript and automated regression suite.
- [x] Isolated PostgreSQL suite, including migrations and concurrent workers.
- [x] 2,000-case simulated volume check.
- [x] Gold development replay and confirmation variants.
- [x] Synthetic sandbox reads and five action endpoints exercised.
- [x] Local operations desk queue, metrics, takeover and template delivery
  observed in a browser.
- [x] Sandbox desk launcher smoke-tested with eight synthetic cases.
- [x] Demo walkthrough and evaluation report prepared.

## Remaining decisions and checks

- [ ] Obtain the TMS team's definition of operation-specific readback and
  idempotency retention. Keep uncertain normal writes under review.
- [x] Verify read-only manual reconciliation with a deliberately dropped
  sandbox response. One POST, matching visible state, zero settlements.
- [x] Verify concurrent takeover by two independent in-process operator
  sessions. Exactly one succeeds.
- [x] Verify two simultaneous signed-in browser tabs and takeover
  propagation on port 4317. Both tabs used the demo account.
- [ ] Repeat manual reconciliation before the scheduled sweep in a
  real browser. The seeded case was automatically verified first.
- [ ] Resolve the STOP acknowledgment scoring discrepancy with the
  evaluator owner if clarification is available. Preserve immediate silence.
- [ ] Confirm the required submission format with the event instructions.
- [ ] Review the final walkthrough and limitations with the project owner.
- [ ] Obtain explicit approval before pushing, deploying or submitting.

## Final local review

- [x] Final TypeScript, regression and 2,000-case simulation checks passed.
- [x] Isolated PostgreSQL suite passed 107/107 with zero skips.
- [x] All 627 confirmation variants behaved as expected.
- [x] Gold replay produced 285/300 matches, with 15 documented STOP differences.
- [x] Local documentation links and whitespace checks passed.

## Release limits

No production delivery, customer contact coverage, RTO improvement,
reattempt success, resolution latency or cost target has been established.
No independent holdout score has been measured. The supplied dataset
was used during development. The public evaluator remains unexposed.
Production delivery and operational readiness require separate review.

- [x] User manually verified the offline prepaid confirmation and separate
  simulated delivery outcome in the terminal.
- [x] User manually verified offline takeover, local template delivery
  and STOP suppression in the terminal.

## Event submission requirements

The [official rules](https://acciojob.com/aiopen/rules) request a repository,
a live link and three lines of description. They say 26 Dec, 11:59 PM IST
and require the link to remain available until 31 Jan. The
[landing page](https://acciojob.com/aiopen) instead lists 27 Dec.
Confirm the signed-in portal countdown and use the earlier date until
the event resolves the discrepancy.

- [x] Three-line assessment description prepared locally.
- [ ] Confirm portal deadline and submission fields.
- [ ] Obtain approval for hosting, pushing and submission.
- [ ] Verify the approved live link and submit the repository and description.
