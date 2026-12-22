# Try Unsay on your own datapack (about 5 minutes, read-only)

Thank you for trying this. It needs Node 24 or later and git, and it works the same in CMD,
PowerShell, macOS and Linux.

**What it does:** it lists every copy of one fact in one of your Meko datapacks and tells you
which route would remove it. **It removes nothing and changes nothing.** `scan` only reads.

**What it never does:** it never sends the exact words to Meko, never saves them, and never puts
them in a log or a prompt. It searches by what the fact is *about*, then compares the words
itself, on your computer. Your API key stays on your computer, in memory, for the one run.

## 1. Get it

```
git clone https://github.com/Emediong-Etuk/unsay.git
cd unsay
npm install
```

## 2. Pick a fact

Pick a fact that you know is in one of your datapacks, for example a code, a name or a number
that an agent was told. You will need two things:

- **What it is about**, in a few words, for example `side door code`. This part is sent to Meko
  as a search, so don't put the fact itself in it.
- **The exact words**, for example the code itself. You type these into a hidden prompt.

## 3. Run the scan

```
npm run unsay -- scan --datapack <datapack name> --about "<what it is about>"
```

It asks for:

1. **Your Meko API key**, in a hidden prompt, unless a `.env` file in the `unsay` folder has a
   line `MEKO_API_KEY=...`. Never put the key on the command line.
2. **The exact words**, in a hidden prompt.

It then lists what it found: each copy's store and place, with the words masked. It ends with
`Nothing was removed.`

**What it costs you:** a few searches from your Meko allowance, and no turns. On our fake server
a scan uses 2 searches, plus at most 3 more when the datapack has conversations. The summary
prints the exact count from your run.

## 4. Paste the summary back

At the end it prints a block between these two lines:

```
---- Unsay scan summary (safe to paste: counts only, no words, names, IDs or keys) ----
...
---- end of summary ----
```

Please paste that block back in the Discord thread. It holds only counts:

- copies found per store;
- each store's status and how much of it was read;
- whether conversation search is on;
- the number of conversations;
- the route it would take;
- how many Meko calls it made.

It holds no words, no names or IDs, and no keys. A test checks this
(`apps/cli/test/cli.test.ts`, "the scan summary is safe to paste"). Still, read it before you
paste.

Useful to tell us too, if you know it: how many copies **you** expected to find.

## If something goes wrong

- `node: bad option` or a syntax error: your Node is older than 24 (`node --version`).
- `Meko answered: ...` right at the start: Meko refused the key, or could not be reached. Check
  the key and try again.
- `No datapack called "..." in your list`: use the name exactly as it appears there. That line
  lists your datapack names, so leave them out if you paste it.
- `"--about" contains the exact words`: describe the fact instead of quoting it.
- Anything else: paste the error line. It never contains your words or your key.

To remove the copies later, `npm run unsay -- remove` asks before it changes anything. That is
not part of this test.
