# Independent voice streams

Owner approved on 2026-12-20 for M5.2–M5.6.

## Decision

Allocate one browser peer and server-owned SFU session for each active microphone or receiving stream. A participant publishing and listening to two speakers owns three sessions. Negotiations for different streams may run concurrently. A subscription attempt UUID correlates the answer and removal with the authenticated receiver and publication. It grants no authority.

## Consequences

A slow or failed receiver no longer blocks the publisher or other receivers. At full participation N people can require N² SFU sessions and up to N independent ICE transports per browser. Validate relay usage and device capacity before rollout. Drain active rooms before upgrading because the receiving messages change. Schema version 5 journals outstanding shared-session tracks and retires old provider mappings. No compatibility path accepts unscoped answers.
