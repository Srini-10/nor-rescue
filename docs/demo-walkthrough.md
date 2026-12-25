# NDR Rescue demo walkthrough

## Setup

Use Node 24 LTS or the verified Node 26.7.0 environment with the existing
locked dependencies. From the project root run `npm run verify`. The
offline walkthrough needs no external services or customer data.

Run `npm run demo:offline`. Select case 3, type `switch to prepaid`, then
`yes`. The first turn offers confirmation. The second records the simulated
action. Use `/delivered` to supply a separate simulated delivery outcome,
then `/metrics` to inspect the measured cohort.

Select `/case 2`, then `/takeover`, `/clarify` and `STOP`. The local inbox
shows the operator template and STOP suppresses subsequent replies.
Use `/review` to check that no further template is delivered. Use `/quit`
to exit. On an idle case, `/due` twice demonstrates one reminder followed
by handoff.

## Operations desk

Start the existing local demo using the private token procedure in the
README. Open the loopback URL shown by the launcher. Select shipment
suffix 4807 to inspect the simulated uncertain write and subsequent
verification. Select 4808 to take over and preview an operator reply.
Deliver the preview to the demo inbox. Expand the pilot measurements panel
and explain the denominators and unavailable values.

For a browser conversation, select an open unreachable case such as 4801.
Under **Simulate a customer reply**, enter a date within three IST calendar
days, excluding Sunday, and a slot such as `morning`. Process the reply,
then enter `yes` to confirm. Inspect the case activity and status.
The displayed conversation turns are temporary and clear when you switch
cases. Use fictional details only. This control is available in the local
simulator and is absent from the sandbox desk.

The sandbox desk is available separately as described in the README.
It opens up to eight synthetic cases. Ordinary sandbox writes without
operation-specific evidence remain under review. No external messages
are sent.

## What to say during the demo

The 30-minute contact goal, below-24% RTO goal, above-70% reattempt
success goal and below-two-hour median resolution goal are pilot targets.
The simulator exercises the workflow. It does not establish real business
impact. A TMS action and a completed delivery are separate events.
