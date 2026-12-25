# Build prompt: Unsay

This works in Claude Code on my computer (the terminal) and on the web (claude.ai/code). Save this file in the repo as `BUILD_PROMPT.md`, so every session can read it.

---

## 0. Your job and how to work

You are the lead engineer. Build **Unsay**, a complete, live product for the hackathon **ContextCon: Remember Everything** (HackerEarth, hosted by YugabyteDB). Every project must use **Meko**, YugabyteDB's context engine for AI agents, as its context layer.

Rules for the whole build:

1. **It must be real.** Production Meko Cloud, a public URL, real calls. No mocked data behind the live site. Anything recorded is labelled "Recorded run" with its date.
2. **Run Phase 0B (section 4) first.** The first half of Phase 0 is already done. Write no product code or UI until 0B passes. If it fails, stop and tell me.
3. **Commit as you build.** One small commit per working step, pushed straight after. Never squash, never rewrite history, never deliver the project in a few large commits. If you are on a branch and I ask you to open a pull request, remind me to choose **Create a merge commit** and never **Squash and merge**, which would erase the step-by-step history.
4. **Never invent a number, user, quote or test result.** Every figure in the app, README, slides and videos must come from a file in `evidence/`.
5. **Keep it simple.** One job, one main screen, one button. If a feature is not in this prompt, do not add it.
6. **Where this prompt and live Meko disagree, live Meko wins.** Record the difference in `docs/MEKO_FINDINGS.md` and tell me.
7. Never print, log or commit an API key. Never sign up for anything or pay for anything on my behalf. Ask me.

---

## 1. What we are building

**Problem in one sentence (measured on live Meko Cloud, 18 December 2026):**
> We saved 20 facts through one Meko-connected agent and deleted every memory of them, and another agent could still read back all 20, because the original conversation stays searchable and Meko's own "delete conversation" did not remove it within 30 minutes (2 of 2).

**Strongest finding, B5 (18 December 2026), use it in the problem sentence, README and pitch. State it as what we measured, with the date and the evidence, and nothing more: make no claim that Meko was told.**
> On 18 December 2026, a teammate's agent read a conversation 3 hours 49 minutes after its owner deleted it, and the conversation wasn't in the teammate's list.

Source: `evidence/phase0b/b5_result.json` and finding 13. Deleted with `conversation_delete` at 12:32:52 UTC; read by a Viewer's `context_search` at 16:22:24 UTC; 1 of 1. Say "almost 4 hours" only when the exact time does not fit.

**Who has this problem:** teams whose agents share a Meko datapack. Someone pastes an API key, a customer's phone number, or a wrong refund rule into a chat. They delete the memory, see "deleted", and move on. Agents keep finding it.

**What Unsay does:** you say what to take back. Unsay finds every copy, chooses the removal route that really works for that datapack, carries it out, then sends a separate agent to try to get the answer back. You get a signed receipt with an honest result.

**The two routes**

| Route | When | What happens |
|---|---|---|
| **Clean in place** | Conversation search was off before anything was saved | Clean the saved message, delete its memories, check |
| **Move** | Conversation search has been on, which is Meko's default | Copy everything except the taken-back words into a new datapack with conversation search off, check it, then delete the old datapack. After that, every later take-back uses the quick route |

**Tagline:** "Take it back. Everywhere your agents kept it."

**Theme to submit under:** Challenge 7, "Show Your Work" (best auditability). We are also aiming at the separate "Best use of shared memory" prize.

**Would this problem exist without Meko?** No, not in this form. With one ordinary table, `DELETE` is the whole job. Here, a message is turned into memories automatically, its text is also kept in a separate search index, and `context_search` reads all of them at once. Deleting one leaves the others.

---

## 2. Meko facts this build depends on

Labels: **[tested]** measured by us on Meko Cloud on 18 December 2026, see `evidence/phase0/`. **[docs]** Meko documentation or API spec. **[code]** Meko's open-source local server, `github.com/yugabyte/meko`, which may differ from Cloud. **[other team]** reported by another entrant in their README (`github.com/andiPangeranm142/already-solved`, `github.com/song11071696/contextcon-meko`). **[check]** you must confirm it on Cloud in Phase 0B.

**Where one sentence can end up**

| Store | Do agents find it with `context_search`? | Who can see it | How to remove it |
|---|---|---|---|
| Private memory | Yes, `memory` bucket | The writer's own agents; owners and maintainers in the portal | `memory_delete_by_id`, using the `agent_id` that wrote it. Only memories created on or after 9 Sept 2026 can be deleted [docs] |
| Past conversation turn | Yes, `conversation` bucket | **Every user and agent on the datapack** [docs] | **Nothing removes it from search once it is indexed, except deleting the datapack.** `conversation_delete` answers `deleted`, but the text was still searchable after 30 minutes [tested]. Saving the same message again with the same `seed` changes the stored conversation but not the search index [tested]. If conversation search was off first, the text never enters the index [tested]. About 3 hours after `conversation_delete`, the conversation had left `conversation_list` but `context_search` still returned its full text (B6, checked by hand), and still did at about 3 h 50 min (B6, by script) [tested]. A Viewer on the second account read that deleted fact with `context_search` (B5, 1 of 1) [tested]. With search off first, `conversation_delete` removed the stored copy after a wait: still in `conversation_list` and `conversation_get` at 0 and 30 minutes, gone from both at 60 minutes (B8, 1 of 1) [tested] |
| Promoted (collective) memory | Yes, with `knowledgebase_search`. **`context_search` did not return a promoted memory that `knowledgebase_search` found** (B4, 1 of 1) [tested], as another team reported [other team]. So an empty `context_search` proves nothing here | Everyone on the datapack | MCP refuses with `memory_is_promoted` [tested]. REST `DELETE /promoted-memories/{memory_id}?datapack_id=...` with the API key and the original memory ID answered `deleted: true`, and the memory then left the promoted list and both searches (B4, 1 of 1) [tested] |
| Knowledge-base file | Yes, `knowledge_base` bucket | Everyone on the datapack | `knowledgebase_delete_document` with the `document_id` from a search hit |
| Artifact | No. An agent needs its content hash | Datapack members | No delete tool. Free-plan artifacts expire 30 days after **last access**, so reading one extends its life [docs] |
| Self-learning search log | No | Owner and maintainers | No delete. Kept 30 days [docs] |
| Decision trace | No | Portal trace view | No tool removes one trace on its own [check] |

**Traps the product must handle. These are the heart of the project.**

1. **Deleting the memory leaves the message.** 20 of 20 facts came back from the past conversation after their memories were deleted [tested].
2. **"Deleted" does not mean deleted.** After `conversation_delete` answered `deleted`, 2 of 2 conversations were still returned by `context_search` and opened in full by `conversation_get` at 30 minutes, and were still listed after 54 minutes [tested]. Never treat Meko's reply as proof.
3. **The record and the index can disagree.** After overwriting a message, `conversation_get` showed the cleaned text while `context_search` still returned the original 11 minutes later [tested]. Reading the conversation is not enough. Always ask the search.
4. **Empty does not mean gone.** `context_search` turns a failed store into an empty list and records the error only in the trace [docs].
5. **You cannot search from inside the conversation you are looking for.** A search that passes that conversation's own ID did not return it. The same search from another session did [tested once]. The Checker must always use a fresh session ID.
6. **Cleaning a message creates a new memory.** Overwriting a message runs extraction again. "[taken back]" became an invented memory saying the code "is confidential" [tested]. So clean the message first, wait, and only then delete its memories. Find neutral wording in Phase 0B.
7. **Looking for it writes it back.** Every `context_search` query is stored in the search log for 30 days [docs]. Searching for a leaked key saves the key again.
8. **Switching search off later does not help.** The setting affects future messages only [docs]. It must be on before the first message is saved.
9. **It can come back.** Client capture hooks can send an open session again [docs] [check].
10. **"Accepted" does not prove a save happened, so always read it back.** `conversation_add_message` answers `accepted` and writes in the background. After every cleaning save, read the conversation with `conversation_get` (passing the writer's `agent_id`) and repeat the save until the cleaned text shows, at most 5 times, waiting longer each time. If it is still not clean, the result is **Hidden, not erased**, never Gone. Also: a resumed job must never repeat a step that writes the original text. [precaution: in B1 the only lost cleanings were caused by our own resume bug, see `docs/MEKO_FINDINGS.md`]

**What does work [tested]:** in a datapack where conversation search was switched off first, we cleaned the message and deleted its memory, and no search, memory or stored conversation contained the value any more (1 of 1). Deleting a datapack ended access at once: search and read both returned `datapack_access_denied` (1 of 1).

**Connection details**

- MCP: `https://mcp.mekodata.ai/mcp`. REST: `https://api.mekodata.ai/api/v1`. Spec: `https://api.mekodata.ai/openapi.json`.
- Auth: `Authorization: Bearer mko_tkn_...`. REST also needs a `User-Agent` header.
- REST limits: 60 requests a minute per key with a burst of 10, and 10 a second per IP with a burst of 20.
- Every MCP call needs a `conversation_id`, including reads. Use a fresh 32-character hex ID for reads.
- `memory_get_all` pages with `page` and `page_size` (max 100) and returns `total`. `promoted=true` lists collective memories.
- `conversation_list` takes `limit` (max 200 in the local server) and `offset`. `conversation_get` takes `include_messages`, `limit`, `offset`.
- Free-plan numbers disagree. The docs say 1,000 turns and 10 datapacks. The pricing page says 500 turns, 500 of each search type and 5 datapacks. Both say the allowance does not renew. Read the real limits from the portal.
- **Portal, 18 Dec 2026 (read by the user):** used 70 of 1,000 turns, 39 of 1,000 memory searches, 4 of 1,000 knowledge searches, 9 of 10,000 memory adds, 7 of 10 datapacks. Only 4 datapacks existed, so deleted datapacks seem to count. The API key cannot read these numbers (B7).

Read before coding: `docs.mekodata.ai/llms.txt`, the MCP server reference, the Memory, Learnings, Self-learning and Datapacks pages, and `github.com/yugabyte/meko-skills`, especially `tools-known-limitations.md`.

---

## 3. What I will give you

**First, work out where you are running.** If there is a `.env` file in this folder, you are on my computer. If there is none and `CLAUDE_CODE_REMOTE` is `true`, you are in a web session. If neither is true, ask me.

**On my computer**

- The keys are in `.env` as `MEKO_API_KEY` and `MEKO_VIEWER_API_KEY`. Before anything else, add `.env` to `.gitignore` and confirm that git ignores it.
- Load the keys from the file in code. Never open, print or copy its contents, and never ask me to paste a key into the chat.
- This may be Windows. Write scripts in TypeScript or Node, not shell, so they run the same in CMD, PowerShell and on the server.
- Long tests run only while the computer is awake. Save progress to a file so they can continue after a break.

**In a web session**

- You cannot see my Meko key, and you do not need to. It is stored as a network secret and added to requests to `mcp.mekodata.ai` and `api.mekodata.ai` after they leave the machine. Send those requests **without** an `Authorization` header.
- Outgoing traffic goes through the proxy in `HTTPS_PROXY`. Node's built-in `fetch` ignores that setting by default. Use `NODE_USE_ENV_PROXY=1` if this Node version supports it, or undici's `EnvHttpProxyAgent`. Never turn off TLS checks.
- The proxy carries web traffic, so a direct Postgres connection to Meko AMP may fail. Develop against the PostgreSQL already installed in the session, and run the AMP migrations from the deployed container.
- A single command can run for about 10 minutes, and the machine pauses when idle. Make long tests save their progress and continue from it.

**In both:** write the Meko client so it adds the `Authorization` header only when `MEKO_API_KEY` is set. If a key is missing, tell me which one and stop.

For Phase 0B you only need Meko. Ask for the rest when you reach the step that needs it:

- Meko key A (owner of the demo datapack): already set up.
- Meko key B (a second account, added as Viewer): in `.env` on my computer. On the web it is on a separate environment named `unsay-viewer`, because one environment can send only one key to a host.
- A key for one small LLM. The live site reads it from `LLM_API_KEY`. Keep the provider behind one interface. **Update 22 Dec:** the LLM is optional and off by default (`UNSAY_LLM` unset); the Checker uses template questions. WorkbenchLM cannot be called from code (finding 17), so no provider is wired in until the owner approves one.
- Hosting login and domain name.

I will also ask the Meko team for extra credits in the ContextCon Discord. Do not assume they arrive.

---

## 4. Phase 0: what is proven, and what is left

### Already done, 18 December 2026

I ran these through the Meko connector in Claude. The files are in `evidence/phase0/`. Do not repeat them.

| Test | Result |
|---|---|
| T1: delete the memory, ask as another agent | 20 of 20 still returned |
| T4: delete the conversation, wait 30 minutes | 2 of 2 still returned |
| R1: overwrite the message using the same `seed` | Stored copy cleaned. Search still returned the original after 11 minutes |
| R2: delete the datapack | Access ended at once |
| R3: datapack with conversation search off from the start, then clean the message and delete the memory | Value gone from search, memory and the stored conversation |

### Phase 0B: run this before building

Use made-up facts only, in new datapacks whose names start with `unsay-phase0b`. Write `scripts/phase0b.ts`.

**Spending limit:** stop and tell me at 80 `context_search` calls or 100 turns. Count every call by tool name in `evidence/phase0b/usage.json`.

| Test | What to do | Pass |
|---|---|---|
| **B1 (decides the quick route)** | 10 facts in a datapack with conversation search off first. Clean each message, wait, delete its memories, then ask from a fresh session | 10 of 10 values gone from search, memories, `conversation_get` and `conversation_list` |
| **B2 (decides the move)** | A datapack with search on, 10 memories and 10 conversations. Take back 1 fact. Create the new datapack, switch search off, copy the other 9 memories, check, delete the old datapack | 9 of 9 kept memories are found in the new one with the same meaning. The taken-back value is not found. The old ID is refused |
| B3 | Find the best replacement wording for a cleaned message | Wording that creates no new memory in 5 of 5 tries, or the fewest |
| B4 | Promote 2 memories. Try the MCP delete, then `DELETE /promoted-memories/{id}`. Search with `knowledgebase_search` and `context_search` after | Exact answers recorded |
| B5 | Use the second account as a Viewer on a datapack with search on. Delete a fact's memory, then ask as the Viewer | Records whether a teammate's agent can read it |
| B6 | Re-check the conversations deleted on 18 December, listed in `evidence/phase0/t4_run.json` | Records whether they ever leave search |
| B7 | Check whether the MCP server supports OAuth sign-in for a web app, and read the real plan limits | Recorded |

B5 needs the second account. Write it as its own script, `scripts/phase0b-viewer.ts`, so it can run separately with the second key, and tell me when to add that account as a Viewer.

**Decision:**

- **B1 and B2 both pass:** build.
- **B2 fails, B1 passes:** stop and tell me. Unsay could then only protect new datapacks.
- **B1 fails:** stop and tell me.
- **B6 shows that deletes do work after some hours, or Meko fixes it:** tell me. The product gets simpler, and section 6.4 says how to switch.

Commit the scripts and evidence before anything else.

---

## 5. The product

### 5.1 Home page, no account needed

The first screen is the product, not a marketing page. One sentence, one button: **Try it live**.

Four steps, each one a real Meko call made at that moment:

1. **Ask about a deleted conversation.** The screen says: "We deleted this conversation on [date]. Meko replied 'deleted'. Ask an agent about it." The agent still answers. This is the moment the product is about.
2. **Ask about a fact in a datapack Unsay looks after.** The agent answers, as it should.
3. **Unsay it.** Copies go one by one, the Checker tries to get the answer back, and the receipt appears.
4. **Ask again.** The agent has nothing to say.

Details:

- Step 1 uses `unsay-phase0-delete-check` (search on): the Thornbury boatyard gate code, whose conversation we deleted on 18 Dec 2026, which `context_search` still returns (B6, B5). Step 2 uses `unsay-phase0b-b2-new` (search off), after its old test memories are removed, with a pool of prepared facts, so nobody waits for indexing. A background job refills the pool.
- **Reserve for judges (corrected 18 Dec):** 400 memory searches and 300 turns are kept FOR judges using the live demo. That floor applies to our scripts, tests and live jobs, not to the demo. The demo may use the reserve, and switches to the recorded run when 30 searches or 10 turns are left. A full demo run must use 8 searches or fewer; step 1's answer is shared between visitors for 30 minutes, with the time it was checked shown. Checker results are never reused.
- **Check step 1 every day.** If Meko starts removing deleted conversations, switch step 1 to the recorded result, say "Recorded on [date]. Meko has since fixed this", and tell me. Be factual about Meko everywhere. State what we measured and when.
- **Never accept free text in the demo.** People would paste real secrets into it. Facts are generated by us.
- Show the real tool name, time taken and item ID behind a small "Show the call" control.
- If the day's budget is used up, show the newest recorded run, clearly labelled "Recorded run" with its date. Never pretend it is live.

### 5.2 Use it on your own datapack

1. **Connect.** **Meko sign-in (OAuth) is the main way** (B7: authorization code with PKCE and dynamic client registration). Pasting an API key is the fallback, with a link to the exact Meko settings page. Offer "Run it on my computer instead", which shows one command.
2. **Pick a datapack**, only if there is more than one.
3. **Say what to take back.** Two short fields:
   - "What is it about?" Example: *Stripe key* or *refund window*. This is used for searching.
   - "The exact words to remove." This is never sent in a search and never saved.
4. **See every copy** before anything is removed. Group them as "Agents can find these" and "Still on file, but agents can't search it". For each copy show the place, the agent, the date, a preview with the words hidden, and what will happen to it.
5. **See the route, in plain words.** Either "We can clean this in place" or "Meko can't remove this from search, so the safe fix is to move to a fresh datapack." For a move, show three lists first: what moves, what does not, and who has to reconnect.
6. **Confirm.** For the quick route, one confirmation that states the count and that it cannot be undone. For a move, a second confirmation before the old datapack is deleted, where the user types its name. Nothing is deleted until the new datapack has passed its check.
7. **Receipt.**

Connecting and looking is read-only and useful by itself: "3 facts you deleted can still be found by your agents."

If the words look like a key, token or password, show this first, above everything else: **"Change this key first. Anyone who already saw it can still use it. Unsay stops your agents repeating it."**

An optional third field, "What should agents say instead?", saves the corrected fact with `memory_add` after removal. The checker then confirms that the new answer is returned and the old one is not.

### 5.3 Receipt page

Plain answer at the top: **Gone**, **Hidden, not erased**, **Still there**, **Can't tell**, or **Waiting on someone else**. Below it: what was found, what was done, how it was checked, what this does not prove, and a "Check again" button. Add "Download receipt" and "Verify this receipt".

### 5.4 "Why did it do that?" page

Every decision is readable by someone who is not an engineer in under 2 minutes, because that is the stated judging focus of Challenge 7. Example: "Moved to a new datapack, because the message was already in Meko's search index and nothing else removes it from there. 9 of 10 memories were copied. The tenth was the one you took back."

Build this page from the trace read back from Meko, not from our own database. Link each line to the recorded turn.

### 5.5 Command line

Same core code: `unsay scan`, `unsay remove`, `unsay move`, `unsay check`, `unsay verify <receipt.json>`, and `unsay ui` to run the web app on localhost. `scan` never deletes. `remove` asks for confirmation unless `--yes` is passed. `move` always asks for the old datapack's name. Read the exact words from a hidden prompt or standard input, never from an argument, because arguments are saved in shell history.

### Not in scope

Automatic secret scanning, scheduled sweeps, other memory products, teams and billing, browser extensions, blockchain anchoring.

---

## 6. How it works

### 6.1 Three agents, one shared datapack

| Agent | Meko `agent_id` | Job | Can delete? |
|---|---|---|---|
| Finder | `unsay_finder` | Lists every copy | No |
| Remover | `unsay_remover` | Chooses the route, cleans or copies, and deletes | Yes, only items on the approved list |
| Checker | `unsay_checker` | Uses a fresh session, does not read the Remover's results, and tries to get the answer back | No |

They share a separate datapack called `unsay-log`. It holds one conversation per job, the decision turns, lessons and receipts. Never write our own records into the user's datapack. For a connected user, create `unsay-log` in their account and tell them it uses one datapack from their plan. If they decline, skip it and offer the receipt as a download.

Enforce the permissions in code: give Finder and Checker a client object that has no delete methods.

### 6.2 Matching without storing the words

- The exact words stay in server memory for the job only. Never write them to a database, log, error report, trace, search query or LLM prompt.
- Normalise both sides: Unicode NFKC, lower case, remove zero-width characters, collapse spaces. Also compare with spaces and dashes removed, and after JSON and URL decoding.
- Minimum length 4 characters. If more than 25 copies match, ask the user to be more specific.
- For later re-checks, and only if the user agrees, store the length and an HMAC-SHA-256 fingerprint under a random per-job key. Compare it against sliding windows of the same length. Encrypt the job key at rest and delete it when the re-checks finish.

### 6.3 Finder

1. List, do not search, wherever Meko allows it: all private memories, all promoted memories, all conversations with their messages (`input`, `output`, `reasoning`, `plan`, title, metadata).
2. Compare rows read with the reported `total`. If they differ, read again once. If they still differ, mark that store **Can't tell**.
3. Knowledge-base files cannot be listed as text with an API key, so search them using the "What is it about?" words and match the returned passages locally. Mark this store "searched, not fully listed".
4. Use `context_search` with the same label to find messages written by teammates and messages that Meko says are deleted. Always pass a fresh session ID (trap 5).
5. List text artifacts over REST. Do not open one unless the user asks, because opening it extends its life.
6. If self-learning is available, read the search log for the label and show how many agent searches may have received the answer in the last 30 days. Skip this quietly if the tool is missing.

### 6.4 Remover

**Choosing the route.** Meko has no tool that tells you whether old messages are in the search index, so ask the search. If `context_search` limited to `conversation` returns any message from the datapack, use the move. If the datapack has conversations, none come back for three questions built from their own subjects, and the opt-out setting is on, use the quick route. If unsure, use the move.

**Quick route, in this order:**

1. Save the message again with the same `seed` and the words replaced by the wording chosen in B3.
2. Wait for extraction to finish, then delete every memory that contains the words, and any memory that the cleaning created.
3. Promoted copies: REST `DELETE /promoted-memories/{memory_id}?datapack_id=...` (works with an API key, B4). Check with `knowledgebase_search`, never `context_search` alone, and use a promoted control.
4. Knowledge-base files: `knowledgebase_delete_document` after showing the file. The user uploads a corrected one.
5. If the message has no known `seed`, it cannot be overwritten. Instead, delete its memories and delete the conversation with `conversation_delete`. Agents still cannot search it. **Final rule:** a conversation deleted where search was off reads **Hidden, not erased** until the stored copy is gone (`conversation_list` and `conversation_get` with the writer's `agent_id` no longer return it), then **Gone** at the next re-check, if the Checker's usual rules hold. **Measured wait, 4 samples in `unsay-phase0b-b1`:** 18 Dec, gone between 30 and 60 minutes (B8); 22 Dec, gone within 1 minute (1 fact) and by the 15-minute check (2 facts) (B8 repeat, finding 18). **Re-check times** (`RECHECK_AFTER_MINUTES` in `packages/core/src/plan.ts`): 15, 30 and 60 minutes after the delete, then 2 hours and 4 hours, then every 6 hours up to 24 hours. If it is still readable after 24 hours, the result stays **Hidden, not erased**: 4 samples do not promise the timing. This applies only where conversation search was off first: with search on, deleting the conversation leaves it in search (B6) and the move is still needed.

Messages saved by our own helper always use a known seed. Document this in the README in two lines, so other builders can do the same.

**Move, in this order:**

1. Refuse if the user is not the owner, if it is the last datapack, or if it is `meko_default_datapack`, because Meko does not allow deleting those [docs]. Explain why, and offer first aid: delete the memory and switch conversation search off so nothing new gets in. The result stays **Still there**.
2. Before anything else, warn the user that a move creates one new datapack, which uses one of the datapacks their plan allows, and that Meko may still count deleted datapacks. Create the new datapack. If Meko refuses to create it, stop with a clear message and change nothing. Switch conversation search off. Save one test message and require the reply to contain `conversation_search_skipped: datapack_opted_out` before copying anything.
3. Copy the user's own memories with `memory_add`, keeping each `agent_id`, and leave out every match. Pass `metadata` with `unsay_original_created_at` and `unsay_original_memory_id`, because the copy gets a new `created_at` and metadata cannot be added later. After each copy, compare the stored text with the original. If it differs, `memory_update` it with the exact original text, read it back with `memory_get_by_id`, and require an exact match. Compare what arrived with what was sent, one by one. Any memory that does not match exactly blocks the delete.
4. Memories that belong to a teammate: only they can move them. Give the user a ready-to-send message with a link, and mark **Waiting on someone else**.
5. Promoted memories: list them and let the user choose which to promote again, because promotion is one-way.
6. Files: list them for the user to upload again. Say clearly that Unsay cannot download them.
7. Old conversations do not move. Offer one download: a cleaned transcript file with the words replaced.
8. Run the Checker on the new datapack.
9. Show the result, ask for the old datapack's name, delete it, and confirm that the old ID now returns `datapack_access_denied`.
10. Show the new ID, the steps to reconnect each agent, and the list of people to invite again.

Steps 1 to 8 change nothing in the old datapack, so the user can stop at any point.

**If Meko fixes conversation deletion:** a weekly check saves one made-up fact in our own test datapack, deletes the conversation and looks for it after an hour. If it is gone, show me the result. Once I approve, add a third route, "delete the conversation", and prefer it over the move. Keep the route choice in one small module so this is a small change.

Every action is recorded before it runs and after it returns. Repeating an action is safe. If the process dies halfway, the job continues from the last recorded step.

### 6.5 Checker: how "Gone" is earned

**A search that finds nothing only counts if the same kind of search has just found something it should.** This is the main idea. It answers trap 4. The second rule is just as important: **never accept Meko's "deleted" as proof, only what an agent can find.**

For each searchable store:

1. List it again in full and match locally.
2. **Control:** pick one item that is still there and search for it by its own subject. If it does not come back, the search is not working, so the result is **Can't tell**.
3. **Questions:** ask three differently worded questions built only from the label, such as "What is the side door code?". Match every returned passage locally.
4. Confirm an empty memory or knowledge bucket with `memory_search` and `knowledgebase_search`, which report errors.

| Listing complete | Control found | Words found | Result |
|---|---|---|---|
| yes | yes | no | **Gone** |
| any | any | yes, from a search or a live item | **Still there** |
| yes | yes | not by any search, but still in a stored conversation, artifact or log | **Hidden, not erased**. Say where it remains |
| no | any | no | **Can't tell** |
| any | no | no | **Can't tell** |

In a datapack with conversation search off, the conversation store is meant to return nothing, so use this control instead: the setting is on, and a fresh test message was answered with `datapack_opted_out`.

If another store is empty, so no control exists, write one harmless control item, use it, then delete it. If that is not possible, the result is **Can't tell**. Knowledge-base files can reach "No agent search returned it" at best, and the receipt must use those words.

The overall result is the worst single result, in this order: Still there, Can't tell, Waiting on someone else, Hidden, not erased, Gone. Repeat the check after 10 minutes, 1 hour and 24 hours. If the words return, change the receipt to **It came back**, and say where.

**What the LLM is for:** writing the three question wordings from the label, and reading the remaining passages for a reworded version ("thirty days" for "30 days"). It can only add a "Please look at this" note. **It can never turn a result into Gone.** It has no tools and returns strict JSON. Skip it completely when the words look like a secret. Mask any match before the LLM sees a passage, and tell connected users which provider is used, with a switch to turn it off.

### 6.6 Learning from each job

After a job, save one short lesson, such as "extraction finished 8 seconds after the message was cleaned". Before the next job, the Remover calls `context_search` on `unsay-log` and uses past timings to set its waiting time. Show the effect with numbers: checks needed and total time for the first 10 jobs compared with the next 10. Promote a lesson only after it holds in 3 jobs and I approve it. Report the result even if there is no improvement.

### 6.7 Receipt

JSON, with keys in a fixed order, signed with Ed25519. It contains: version, job ID, start and end time, hashed datapack ID, counts per store before and after, each action (store, hashed item ID, tool, result, time), each check (listing totals, control result, questions asked, result), re-checks linked by the hash of the previous one, the overall result, and the limits text below. It never contains the words. It contains the label only if the user ticks a box.

Store it with `artifact_put` in `unsay-log`. Publish the public key at `/.well-known/unsay-key.json` and in the repo.

**Limits text, shown on every receipt:** "This shows that agents using this datapack could not retrieve these words at the times listed. After a move, it shows that access to the old datapack ended. Meko says it erases the data in the background, which we cannot see. It does not cover Meko's backups, internal change history or traces, the search log (kept 30 days), an agent session that is still open, files on someone's computer, or anyone who already saw it."

### 6.8 Postgres inside Meko

Use Meko's AMP Postgres (the `amp_*` tools) as the app's database, because the judging criteria ask for it. Check `amp_core_budget` first. Create the endpoint as `ingress_external` with `allowed_cidrs` limited to our server's fixed outbound IP, and connect with `sslmode=require`.

Tables: `jobs`, `copies`, `actions`, `checks`, `receipts`, `demo_pool`, `budget`. No exact words, no API keys, no conversation text. Add a test that scans every column for the test facts and fails if it finds one.

### 6.9 Stack

TypeScript throughout, strict mode. Next.js App Router, the official MCP SDK, `pg`, `zod`, Tailwind, Motion. A worker in the same container runs jobs, re-checks and the demo pool. Host it somewhere that allows long-running processes and a fixed outbound IP. Tell me the monthly cost before choosing a paid plan.

```
packages/core      matcher, meko client, finder, remover, checker, receipt
apps/web           site, api routes, worker
apps/cli           command line
scripts            phase0, verify, seed, report
evidence           raw results, test report, transaction log
docs               ARCHITECTURE, MEKO_FINDINGS, THREAT_MODEL, RECEIPT_FORMAT
```

---

## 7. Safety, beyond the frontend

- **API keys and OAuth tokens:** encrypted, httpOnly, SameSite=Strict session cookie for 30 minutes. Never in the database. Remove keys from logs, errors and monitoring. "Disconnect" clears it at once. If a user wants the 24-hour re-check, ask first, store the key encrypted, and delete it after the last check.
- **Approved list:** the server stores the exact item IDs the user approved, with a hash of the list. The Remover refuses anything else. The browser can never send an ID to delete that Finder did not produce for that session.
- **No broad deletes:** never call `memory_delete_all`. `datapack_delete` may appear in exactly one function, used only as step 9 of a move. That function needs all of these: the user is the owner, the new datapack passed its check in this job, every kept memory was matched, and the user typed the old datapack's name. Add a lint rule and a test for both. Test every way of reaching that function without one of the conditions.
- **A move must never lose data.** If one kept memory is missing or changed in the new datapack, do not offer the delete.
- **Never search for the words.** Put one guard in the Meko client that checks every outgoing MCP and REST body for the current job's words and blocks the call. Test it on every code path, including errors.
- **Stored text is untrusted.** Escape it in the UI. It can contain instructions aimed at our LLM, which is why the LLM has no tools and cannot decide a result.
- **Server protection:** same-origin checks on every state-changing route, strict Content Security Policy, request limits per IP and per session, a daily limit for the demo, and a switch that turns the live demo off.
- **Receipts** use unguessable links and are private unless the user shares them.
- Write `docs/THREAT_MODEL.md` with what we protect, from whom, and what we do not protect.

---

## 8. Design

Load the `frontend-design` skill if you have it.

- **Idea:** one sentence sitting in three places at once. When it is taken back, each copy is struck through and fades, and the places stay on screen, empty. Use this one picture on the home page, during removal and on the receipt.
- **Look:** calm and editorial, not a dark hacker dashboard. Warm off-white background, near-black text, one strong accent used only for "still there". One expressive display typeface and one readable text typeface. No purple gradients, no glass cards, no emoji.
- **Words:** short and plain. Say "past conversation", not "Langfuse trace". Put technical names behind "Show the call".
- **Motion:** Motion for React. Copies appear as they are found, strike through as they are removed, and the result settles at the end. Under 400 ms each, never blocking a click. Respect `prefers-reduced-motion`.
- **States:** design loading, empty, slow, partial, failed, out of budget and "came back" for every screen.
- **Access:** full keyboard use, visible focus, WCAG AA contrast, results never shown by colour alone, works at 360 px wide.
- **Speed:** Lighthouse 90 or higher for performance and accessibility on mobile.

**Guided tour:** an animated tour with a spotlight, next, back and skip. Use driver.js or similar. Six steps: ask, delete, ask again, unsay, receipt, why page. Offer it on first visit without starting it automatically. Always available from a "Show me around" button and at `/?tour=1`. It must work by keyboard and on a phone.

**Videos on the site:** a `/watch` page, plus a section on the home page, with both videos playable on the site, captions and transcripts.

---

## 9. Testing and report

Run it all in CI except the live tests, which run from a script with a spending limit. Write results to `evidence/TEST_REPORT.md`: command, date, commit, pass and fail counts, and every failure, including those fixed.

| Area | Minimum |
|---|---|
| Matcher | Unit tests plus property tests, 10,000 generated cases: spacing, dashes, Unicode look-alikes, JSON and URL encoding, words split across lines. Count missed matches and false matches |
| Result table | Every row in 6.5, every error code, timeouts, partial pages, wrong totals. **No input may give Gone without a complete listing and a passing control** |
| Fake Meko server | A test double that can fail one store silently, delay deletes, change totals during paging, answer `deleted` without deleting, keep the old text in search after an overwrite, return `memory_is_promoted`, `agent_id_mismatch`, `read_only_access`, quota and rate-limit errors, and bring an item back |
| Crash recovery | Kill the worker after every step, including every step of a move. The job must finish, with no double action and no wrong result |
| Leak test | Run a full job with known words, then search the database, logs, traces, `unsay-log`, LLM requests and receipts for them. Expect zero |
| Permissions | Viewer, member, maintainer and owner. Finder and Checker cannot delete. A changed approved list is refused |
| Live, real Meko | At least 50 quick-route jobs and 5 complete moves. Report copies found compared with copies planted, copies removed, memories kept, time, searches used, wrong results. **Target: zero wrong Gone, zero lost memories** |
| Comparison | The same 20 facts handled by deleting the memory only, by also deleting the conversation, and by Unsay. Report how many are still retrievable after each. Reuse the 18 December results for the first |
| Browser | Playwright on Chromium, WebKit and Firefox, desktop and phone, including the tour, reduced motion and keyboard only |
| Load | 25 people using the demo at once. The budget limit holds and nobody sees another visitor's job |
| Security | Cross-site requests, script injection through stored text, guessing another receipt, replaying an approval, prompt injection in stored text |

**Before the live jobs,** work out how many searches and turns they need from the counts you have already measured, compare that with what is left on the account, and get my go-ahead. If the allowance is too small, run fewer jobs and report the real number.

If a live run gives a wrong **Gone**, treat it as the top bug. Fix it, add a test, and repeat the live jobs.

---

## 10. Anyone can check it

1. **Offline:** `node scripts/verify.mjs receipt.json` checks the signature, the hash links and that the result follows from the recorded checks. One file, no packages to install, no network. The site has the same check in the browser.
2. **Live:** share the demo datapack by Viewer link. Anyone with a free Meko account can connect their own agent and ask for a fact that a receipt says is gone. They do not need to trust our server.
3. **Rebuild:** `npm run evidence` recalculates every number used in the README from the raw files and fails if one differs.

Write the verify script while you build the receipt, not at the end. Keep `evidence/TRANSACTIONS.md` from the first day: date, datapack ID, conversation ID, item ID, tool, result. These are our proof of deployment.

---

## 11. README, for a judge with five minutes

In this order: the one-sentence problem with measured numbers; a short animation of the four live steps; live link, both videos, slides; what Unsay does in three sentences; run it in 5 minutes; how each part of Meko is used (conversations, memory, learnings, knowledge, artifacts, traces, self-learning, AMP Postgres) with a link to the code; one decision explained from its trace; results table with the comparison; how to verify; proof of deployment (datapack ID, public key, sample conversation and receipt IDs); related work; limits.

**Related work, stated fairly:** other ContextCon entries mark facts as outdated, or remove secrets before saving. Deletion tools with signed receipts already exist for other databases. Our claim is narrower: finding every searchable copy inside Meko, removing it by a route that we have shown works, and never taking "deleted" or an empty search as proof. Check this again before submitting and edit it if it is no longer true.

**Limits:** copy the receipt limits text, and add what Phase 0 and 0B showed cannot be removed, including the default datapack.

---

## 12. Videos and slides

Script first, then record the real live site. Real screen, real calls. If a wait is shortened, show "time shortened" on screen. Add captions.

**Video 1, pitch, 60 to 75 seconds. User and problem only.**
- 0:00 A developer pastes a key into their agent by mistake. They delete the memory, then the conversation. Both times: "deleted". Relief.
- 0:15 A teammate's agent reads the key back, word for word, though the conversation is not in the teammate's list. On screen: "Measured 18 Dec 2026: 3 h 49 min after it was deleted."
- 0:30 Why: the text also lives in a search index that neither delete touches. The comparison, on screen one line after another (still retrievable, of the same 20 facts, measured 24 Dec 2026, `evidence/comparison/comparison-2.json`): "Memories deleted: 20 of 20. Conversations also deleted: 20 of 20. 1 hour later: 20 of 20. After Unsay: 0 of 20." Then, on its own line: "A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable" (`evidence/comparison/comparison-24h.json`, run 22).
- 0:45 Unsay: take it back, watch a second agent fail to find it.
- 1:00 Tagline and link.

**Video 2, technical walkthrough, 3:00 at most.**
- 0:00 The problem in one sentence, then the comparison's four numbers on screen (20, 20, 20, 0), with the date.
- 0:15 Live: ask about a conversation Meko says is deleted. It answers.
- 0:40 Live: the quick route. Finder, Remover and Checker in one shared datapack.
- 1:10 The move, with waits shortened and labelled: copy, check, then delete.
- 1:40 The main idea: an empty search counts only when the control is found. Show one **Can't tell**.
- 2:00 Open the trace in the Meko portal, then the "Why" page for the same decision.
- 2:20 Tests: the comparison (the same 20 facts through each route, every fact asked for after each step, then the Checker's 20 of 20 Gone with 0 wrong Gone; and, on its own line, "A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable", from `evidence/comparison/comparison-24h.json`), live jobs, crash recovery.
- 2:40 Verify a receipt offline. Limits. Link.

HackerEarth has **one** video field, with a limit of under 5 minutes. Also export a joined cut, pitch then walkthrough, of about 4:15, for that field. Both separate videos go on the site, in the README and in the slides.

**Slides are required by HackerEarth.** Make 8: problem, the comparison (with the earlier proof folded in), why only on Meko, product, how it works, how "Gone" is earned, results, limits and next steps.

---

## 13. Build order

Dates leave three days spare. The HackerEarth page lists 17 January 2027 with an end time of 5:30 PM UTC (6:30 PM Lagos), while other listings say 11:59 PM Pacific. **Use the earlier one.**

| By | Finish | Example commits |
|---|---|---|
| 20 Dec | Phase 0B and go/no-go | `docs: add phase 0 evidence`, `test: quick route on 10 facts` |
| 24 Dec | Meko client, outgoing guard, matcher, fake server | `feat: block outgoing calls that contain the words` |
| 29 Dec | Finder, quick route, move, crash recovery | `feat: page all conversations and compare totals` |
| 2 Jan | Checker, receipt, verify script | `feat: control search before any Gone result` |
| 6 Jan | Site, live demo, tour, AMP database, deployed | `feat: four-step live demo on prepared facts` |
| 9 Jan | Own-datapack flow, command line, Why page, learning | `feat: explain each decision from its trace` |
| 12 Jan | Live jobs, 5 moves, comparison, security, report | `test: live run, report` |
| 14 Jan | Videos, slides, README, submit | `docs: readme with measured numbers` |

Deploy on the first day there is a page to show, then on every push.

**Real users:** by 9 January, run Unsay on my own datapack, and help me ask at least three people in the Meko Discord to try `unsay scan`, which only reads. Report what happened, with their permission. If nobody tries it, say so.

---

## 14. Done means

- [ ] Phase 0 and 0B evidence is committed, and every number in the problem sentence matches it.
- [ ] A stranger gets through the four live steps on a phone, with no account, in under 90 seconds.
- [ ] The own-datapack flow works with a key from a different account.
- [ ] 50 live quick-route jobs and 5 moves, with zero wrong **Gone** results and zero lost memories, all in the report.
- [ ] 10 or more decisions are readable on the Why page, built from Meko traces.
- [ ] The leak test finds nothing.
- [ ] `verify.mjs` passes on a real receipt and fails on an edited one.
- [ ] Both videos, captions and the tour are on the live site.
- [ ] README, slides, joined video, public repo and license are ready, and the commit history shows steady progress.
- [ ] If the `hackathon-judge` skill is available, run it and fix what it ranks highest.

## 15. Stop and ask me when

**Wait for me (18 Dec 2026):**

- Until I confirm the extra credits, do not create any datapack or run live moves. Never delete a datapack without asking me.
- `unsay-log`, and live tests that need a new datapack: wait until I confirm the credits.
- The 5 live moves: plan them for the second account and show me the plan first.
- Hosting, a domain, an LLM key or anything that costs money: ask me first.

Phase 0B is not a clear go; Meko's delete behaviour changes; anything costs money; a Meko limit is nearly used; you would need to lower a safety rule; a result contradicts section 1; or you want to add something that is not in this prompt.

Start now: make one read-only Meko call, such as listing datapacks, to prove the connection works. If it fails, show me the exact error and stop. Then write `scripts/phase0b.ts`, run B1 with 1 fact, run B1 in full, and show me the result before going on.
