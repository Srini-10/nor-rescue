# TMS contract questions

The synthetic sandbox exposes shipment status, action-related fields and
timeline events. The observed timeline entries have an event, time and
detail. They do not expose an operation key or NDR incident ID.

## Questions for the TMS owner

1. Which documented read endpoint can identify the result of a specific
   shipment action using the submitted idempotency key?
2. What is the idempotency retention period, and what happens when the
   same key is reused with a different request body?
3. After a response is lost, which readback evidence distinguishes
   accepted, rejected and still-processing actions?
4. How are repeated NDR incidents identified on shipment readback?
5. For payment-mode changes, does PREPAID_PENDING mean only that a
   payment link was requested? Which event establishes payment completion?
6. Does the feed expose the original NDR creation time separately from
   the most recent delivery attempt time?

## Current behavior

The application sends each confirmed operation once. A matching visible
state is reported to the desk as an observation. Ordinary writes remain
under review until operation-specific evidence is available. Opt-out can
be verified from the shipment-wide opt-out flag. The application does not
infer delivery completion from a TMS action.

These questions have not been sent. No owner response has been received.
