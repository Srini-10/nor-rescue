# Discovery: NDR Rescue

Sources: the Round 2 brief, pilot client brief, kickoff transcript and sandbox API documentation. These are desk-research findings, not claims of a new customer interview.

## Problem and desired outcome
The 40-person operations desk reaches only 35% of customers after a non-delivery report (NDR). The pilot aims to contact every NDR within 30 minutes. Over four weeks, the stated goals are to reduce RTO from 31% to below 24%, raise reattempt success above 70%, and bring median resolution time below two hours. These are targets, not results.

## People and workflow
A customer needs a clear, reason-specific conversation and a chance to confirm the next action. An operator needs a live, filterable queue, the conversation and shipment timeline, and a way to take over when automation cannot safely resolve the case.

The service ingests open NDRs from the TMS, starts a conversation, records the customer's decision, validates it, asks for confirmation and writes the confirmed action back. The timeline should show both the decision and the TMS result. Polling remains necessary even with webhooks because the kickoff says events can be dropped.

## Boundaries and failure paths
Support English, Hinglish, Hindi and Tamil. The reason drives the appropriate path: reattempt, address correction, prepaid payment mode or RTO. Validate address and pincode serviceability before an address update. Reattempt dates are today through three days ahead in IST, excluding Sunday; the slot must be morning, afternoon or evening.

A refusal or abuse receives a polite response and an operator handoff. Send at most one reminder for no reply, then hand off. STOP means opt out in the TMS and send no further messages. Do not offer refunds or discounts. Mask personal information in prompts and logs; do not send phone numbers or addresses to the model.

TMS integration must paginate, respect 30 requests per minute per key, honor Retry-After on 429 and retry transient failures with backoff. A confirmed write needs a stable idempotency key, including when the response is lost. Do not mark it complete until the result is known or reconciled.

## Measurement
Track time from NDR creation to first contact, contact coverage within 30 minutes, RTO rate, reattempt success, median resolution time and cost per rescued shipment. Define denominators and observation windows alongside the dashboard; explain cost above ₹10 per rescued shipment. Pilot targets must not be presented as achieved without measured evidence.

## Scope and open questions
The evaluator uses a text conversation interface and checks the underlying TMS writeback. The desk UI needs filters, conversation detail, takeover and metrics. The 2,000 seed events and 300 gold conversations are sandbox evaluation data, not production outcomes.

The actual messaging channel, model provider, hosting account and budget remain to be chosen. Until those are available, external delivery and operating cost cannot be verified. Keep secrets and real customer data out of the repository; record assumptions and test results as the implementation develops.