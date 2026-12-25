# Pitch (video 1, 60 to 75 seconds)

Every figure here comes from `evidence/`. Dates are 18 and 24 December 2026, live Meko Cloud, made-up facts.

**0:00** A developer pastes a key into their agent by mistake. They delete the memory, then the
conversation. Both times Meko says "deleted".

**0:15** A teammate's agent asks about it and reads the key back, word for word. The conversation is
not even in the teammate's list.
On screen: *"Measured on 18 Dec 2026: read 3 h 49 min after it was deleted."*
(`evidence/phase0b/b5_result.json`, finding 13)

**0:30** Why: the text also lives in a search index that neither delete touches. We tried each
route on the same 20 made-up facts. On screen, one line after another, each one still retrievable
out of 20:
*"Memories deleted: 20 of 20. Conversations also deleted: 20 of 20. 1 hour later: 20 of 20. After Unsay: 0 of 20."*
(Measured 24 Dec 2026, `evidence/comparison/comparison-2.json`)
Then, on its own line: *"A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable."* (`evidence/comparison/comparison-24h.json`, run 22)

**0:45** Unsay: say what to take back. It finds every copy, removes it by a route that works, then a
separate agent tries to get it back. You get a signed receipt.

**1:00** "Take it back. Everywhere your agents kept it." Link.
