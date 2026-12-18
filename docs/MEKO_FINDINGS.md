# Meko findings

Where live Meko Cloud differs from the build prompt, or adds something it does not say. Each item gives the date and the evidence.

## 18 December 2026, Phase 0B

1. **`conversation_get` needs the writer's `agent_id`.** Without it, or with another agent's ID, it returns `{"error": "agent_id_mismatch"}` rather than the conversation. A Checker that treats that reply as "no text found" would report a false Gone. That is trap 4 in another form. Fix: read `agent_id` for each conversation from `conversation_list` and pass it to `conversation_get`, and treat any error as **Can't tell**. Our first two B1 checks on fact 1 made this mistake. They are kept as `evidence/phase0b/b1_check_1facts_attempt1_invalid_conversation_get.json` and `..._attempt2_...json`, and are not counted.
2. **`conversation_list` returns each conversation's `first_message` text.** So the listing is a place where the words can appear. After a message is overwritten, it shows the cleaned text.
3. **The reply to an overwrite does not repeat `conversation_search_skipped`.** The first save in an opted-out datapack answers `conversation_search_skipped: datapack_opted_out`. Saving again with the same `seed` answers `accepted` with the same `message_id`, but without that field. The opt-out proof must come from the first save, or from a separate test message.
4. **`conversation_list` also returns the writer's account email (`user_email_id`).** Never show it in the UI or store it in receipts.
5. **Withdrawn: "an overwrite answered `accepted` can fail to land".** First reported here after B1 left facts 2 and 5 holding their original text. The cause was our own bug, not Meko. Our script never marked a fact as saved, so when it resumed after a network crash it saved the original message again, after the cleaning save (`b1_state.json`: fact 2 was saved again at 13:49:03, after the cleaning save at 13:47:45; fact 5 at 13:54:57, after 13:52:53). Meko stored what it was last sent. Lesson for Unsay: a resumed job must never repeat a step that writes the original text. We still read back every cleaning save, as a precaution.
