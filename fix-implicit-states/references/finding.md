# Finding implicit state machines

A state machine is implicit when its states are never listed. Search for the fields first, then confirm by reading who writes them. Two or more writers plus an ordering assumption make a machine worth modeling. One field written in one place does not.

## Signals

**Flags that move together.** Two or more booleans on one object or component: `isLoading`/`isError`/`isSuccess`, `isOpen`/`isClosing`, `isDirty`/`isSaving`/`isSaved`, `connected`/`connecting`/`reconnecting`. N booleans give 2^N combinations. Count how many the code handles.

**Nullable fields used as state.** `paid_at`, `cancelled_at`, `deleted_at`, `verified_at`, `locked_by`, `error`, `result`, `token`. The state is "which of these are set". Look for code that checks one and forgets another.

**A status field with no owner.** A `status`, `state`, `phase`, `step` or `mode` string or enum that many files assign directly. The states are listed, but the transitions aren't: nothing stops `shipped → draft`.

**Conditionals that reconstruct a state.** The same compound test repeated in several places (`if (user && !user.verified && token)`), or long `if`/`else if` chains over several fields. Each is a state someone needed and didn't name.

**Order-dependent calls.** `init()` before `start()`, `open()` before `write()`, "must call `connect` first" in comments, guards such as `if (!this.initialized) throw`, and counters used as state (`retryCount`, `step`, `attempts`).

**Async gaps.** A check followed by an `await` followed by a write based on the check. A handler that sets a flag, awaits, then clears it. Responses applied without checking they're still wanted. These are where interleavings come from.

**Several writers to one row or key.** A request handler, a webhook, a cron job and a queue worker all updating the same record. Read-modify-write without a version, a lock or a conditional `WHERE`.

**Lifecycles spread over storage.** State split between memory and a database, a client and a server, a URL and a store, or two tables. Some event will update one and fail before the other.

**Symptoms in the history.** Bug reports, comments and commits that say "stuck", "spinner never stops", "charged twice", "shouldn't happen", "impossible", "race", "sometimes", "flaky", or defensive resets such as `// just in case` and timeouts that force a flag back.

## Searching

Start broad, then read. Adapt the patterns to the language.

```bash
# clusters of boolean state
rg -n "\b(is|has|should|can|did|was)[A-Z]\w*\s*[:=]" --type ts
rg -n "useState(<boolean>)?\((true|false)\)" -g '*.tsx'      # 3+ in one component
rg -n "\b(loading|pending|submitting|saving|error|success|ready|open|active|done)\b\s*[:=]"

# status fields and who assigns them
rg -n "\b(status|state|phase|stage|step|mode)\b\s*(=[^=]|:)" 
rg -n "(status|state)\s*(===?|!==?)\s*['\"]"                   # every comparison: the real state list

# timestamps and nullable markers used as state
rg -n "\w+(_at|At)\b" -g '*.sql' -g '*schema*' -g '*model*' -g '*migration*'
rg -n "(_at|At|By|_by)\s*(===?|!==?|is)\s*(null|undefined|None|nil)"

# check, await, write
rg -n -U "if \([^)]*\)[^{]*\{[^}]*await" --type ts

# symptoms
rg -n -i "should(n't| not| never) happen|impossible|just in case|race|stuck|hack|invalid state"
git log --oneline -i --grep="stuck\|twice\|race\|duplicate\|double" | head -50
```

Also read: database schemas and migrations (status columns, nullable timestamps, missing constraints), reducers and stores, React components with three or more `useState` calls or a `useEffect` that syncs one piece of state from another, queue and webhook handlers, anything named `*Manager`, `*Controller`, `*Session`, `*Connection`, `*Upload`, `*Checkout`, `*Sync`, `*Wizard`, `*Flow`.

## Confirming a candidate

For each candidate, answer these before it goes in the inventory:

1. **What are the fields?** List them and count the representable combinations.
2. **Who writes them?** Every function, with `file:line`. Include other services and scheduled jobs.
3. **Which combinations does the code handle?** If representable is larger than handled, the difference is the risk.
4. **Can two writers overlap?** Any `await`, network call, queue, second process, second tab or second device between a read and the write that depends on it.
5. **What would a wrong state cost?** Money, data, security and a stuck user rank above a wrong label.

## What isn't worth modeling

- A single boolean with one writer, or a toggle with no ordering rules.
- State that is already an explicit machine (XState, a reducer over a discriminated union with an exhaustive switch, a typestate API) and has one writer. List it as "already explicit". Model it only if several actors drive it concurrently.
- Pure derived values.
- Machines whose every bug would be caught by the type checker after a simple union-type refactor and that have no async or concurrent writers. Do the refactor (Phase 5) and skip the model.
