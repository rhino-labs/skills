---
name: fix-implicit-states
description: Find the implicit state machines in a codebase (lifecycles spread across boolean flags, nullable timestamps, status strings and scattered conditionals), model each one and check it exhaustively with a TLA+ model checker to surface the bugs that tests miss (impossible flag combinations, double submits, stale responses, lost updates, states with no way out), then rewrite it as one explicit state machine and verify the fix. Runs on Node with the `tla` package; models are written in TypeScript or TLA+. No Java. Use when the user asks to find or fix implicit state machines, make states explicit, replace boolean flags with a state machine, model-check or formally verify state logic, write a TLA+ spec for existing code, or hunt race conditions and "impossible" states in a lifecycle such as checkout, upload, auth, sync or a job queue.
---

# Fix Implicit States

## Overview

An implicit state machine is a lifecycle that exists only as a pattern in the code: `isLoading`, `error` and `data` set by five handlers, or `paid_at`, `cancelled_at` and `status` written by three services. Nobody listed the states, so nobody decided what happens in most of them. Tests cover the orders of events someone thought of. A model checker covers every order.

The deliverables:

1. An inventory of the implicit state machines, ranked by risk.
2. For each machine worked on: a model of the code **as it is today**, and every violation the checker finds, each reproduced by a failing test in the real code.
3. The machine rewritten as one explicit state and one transition function, with the bugs fixed.
4. A model of the explicit machine, committed with the command to rerun it. In TypeScript projects the model imports the real transition function, so it can't drift from the code.

Read the references when you reach the matching phase:

- `references/finding.md`: where implicit state machines hide and how to search for them.
- `references/modeling.md`: how to write the model, what the environment must be allowed to do, the properties to check, how to read the checker's output, and the tool's limits.
- `references/example/`: one worked example, tested. `order.asis.model.ts` (as-is, finds two bugs), `order-machine.ts` (the explicit machine), `order.model.ts` (the model that drives it), and `Order.tla` with `Order.cfg` (the as-is model in TLA+, for codebases that aren't TypeScript).

`scripts/check.mjs` runs the checker and prints one shortest counterexample per violated property. It needs Node only. Before every run it checks npm for a newer release of `tla`: with no project install it uses the newest one, and with a project install it prints `UPDATE AVAILABLE` and the command. When you see that, update the project's `tla` and rerun before trusting the result.

```bash
node scripts/check.mjs path/to/order.model.ts
node scripts/check.mjs path/to/Order.tla
```

## Ground rules

1. **Model the code, not the intent.** The first model copies every guard exactly as written, including the missing ones. A model of what the code is supposed to do verifies nothing.
2. **The environment is hostile.** Users double-click. Responses arrive late, twice, out of order, or after the user left. Processes die between two writes. If the code doesn't prevent an event, the model must allow it.
3. **A counterexample is a claim until a test reproduces it.** Turn each trace into a failing test against the real code. If it can't be reproduced, the model is wrong: fix the model and say so. Never report an unreproduced trace as a bug.
4. **Find first, change later.** Don't refactor until the as-is model has been checked and the findings confirmed. Refactoring first hides the bugs and loses the evidence.
5. **One machine at a time.** Each machine gets its own small model. Don't model the whole application.
6. **Changing behavior needs approval.** Making the state explicit must not change behavior. Each bug fix does, so list the fixes and get the user's approval before applying them.

## Phase 1: Find the implicit state machines

Follow `references/finding.md`. Search the whole codebase, then read the code around each hit: a state machine is confirmed by the handlers that write the fields, not by the fields.

Report an inventory table, highest risk first:

| Machine | Where the state lives | Who writes it | Why it's risky |
| --- | --- | --- | --- |
| Order lifecycle | `isSubmitting`, `paidAt`, `cancelledAt` on `Order` | `submitOrder`, `cancelOrder`, 2 webhooks | 3 flags give 8 combinations and the code handles 4. Async webhooks. Money. |

Rank by: money or data loss if it goes wrong, async or concurrent writers, number of writers, number of representable combinations against the number handled, and bug reports that sound like "stuck" or "happened twice".

If the user named a machine, work on that one. Otherwise recommend the top one to three and confirm the choice before modeling. The inventory is useful by itself, so deliver it even if the work stops here.

## Phase 2: Extract what the code does today

For the chosen machine, read every line that reads or writes its state, and write down:

- **State variables:** every field the code branches on, with its type and where it's stored (memory, a React hook, a database row, a URL, a cache). Don't merge fields yet. Three booleans stay three booleans, because the combinations nobody intended are what the checker is looking for.
- **Events:** everything that changes them. User actions, responses, webhooks, timers, retries, other processes, page reloads, process crashes.
- **Per event:** the guard the code really has (often none), the writes in order, and whether another event can happen between two of those writes. Every `await`, network call or separate database statement is a point where it can.
- **Intended rules**, from names, comments, tests, docs and the user: what must never happen, and what must eventually happen. Ask the user about any rule you're guessing.

Cite `file:line` for every guard and write. This table is the first explicit version of the machine.

## Phase 3: Model it as it is, and check it

Follow `references/modeling.md`. In a TypeScript or JavaScript codebase write the model in TypeScript (`<name>.asis.model.ts`). Otherwise write TLA+ (`<Name>.tla` and `<Name>.cfg`). Both run through `scripts/check.mjs`.

- One variable per state field from Phase 2. One action per event, named after the function it models, with the guard copied from the code and a comment giving its `file:line`.
- Add environment state the code can't see but depends on: requests in flight, the worker that holds a stale read, the number of deliveries of a webhook.
- Write the intended rules as properties: invariants for forbidden combinations, `@always` for forbidden transitions, `@leadsTo` for things that must eventually resolve.
- Write a `probe` for every state and every interesting end result. Probes must fail (see the reference). They prove the model reaches the places you care about, so that a pass means something.
- Keep bounds small: two actors, two retries, two items. Most state-machine bugs show up at two.

Run the check. Deal with checker errors and unreachable probes first, because they mean the model is wrong. Then read every violation.

## Phase 4: Confirm each finding in the real code

For each violated property:

1. Rewrite the trace as a scenario in the product's terms: "Submit, then Cancel before the payment webhook arrives. The webhook marks the order paid. The order is now paid and cancelled."
2. Check each step against the code. Could that event really happen there? If not, the model allowed too much: tighten it, rerun, and drop the finding.
3. Write a failing test that drives the real code through the same steps, in the project's test framework. Control the ordering with what the project already uses: fake timers, deferred promises, a mocked client, two transactions.
4. Classify it: **bug** (reproduced), **model error** (fixed in the model), or **accepted** (real, but the user says it's fine. Record why, and encode it in the property so the check passes).

Report the confirmed bugs with their traces and tests before changing anything. Ask which to fix.

## Phase 5: Make the machine explicit

Rewrite the machine in the project's own language, idioms and libraries. Don't add a state machine library the project doesn't already use.

- **One state value** replaces the flags: a discriminated union, enum or sealed type, with the data that only exists in a state attached to that state (`{ status: "failed", error }`). Illegal combinations become impossible to write down.
- **One pure transition function**, `transition(state, event) → state`, with no I/O. It decides every (state, event) pair on purpose, including "ignore". Use an exhaustive `switch` so the compiler flags a missing case.
- **One place writes the state.** Handlers send events and never assign fields. Side effects run from the transition's result, not in the middle of it.
- **Persisted state:** one status column with a constraint on its values, and conditional writes (`UPDATE … WHERE status = 'charging'`) so that a concurrent writer loses cleanly. Plan a migration from the old columns, and treat rows already in an illegal combination as a decision for the user.
- **Derived values stay derived.** `isLoading` becomes `state.status === "loading"`, so call sites keep working.

Do it in two steps, each with its tests green: first the explicit machine with today's behavior (the failing tests from Phase 4 still fail), then the approved fixes, usually new states (`cancelling`) or new guards. The Phase 4 tests now pass.

## Phase 6: Verify the explicit machine

Write the final model (`<name>.model.ts`).

- **TypeScript:** import the real `transition` and call it from the actions, as in `references/example/order.model.ts`. The model then holds only the environment and the properties, and the checker explores the shipped code.
- **Other languages:** write the transition table in TLA+, one action per (state, event) pair, and add a table-driven unit test that asserts the real function agrees with the table on every pair.

Keep every property from Phase 3, restated on the new state. Add a probe per state. The check must pass with every probe reachable. Then:

- Commit the model next to the machine, with the as-is model deleted or kept under a clearly named folder if the user wants the history.
- Add a script (`"check:states": "node …/check.mjs …"` or the project's equivalent) and install `tla` as a dev dependency so the version is locked. Offer to run it in CI. Don't add it to CI unasked.
- Write down when to rerun: any change to the transition function, a new event or state, a new writer, or a change in what the environment can do.

## Report

- **Inventory:** every implicit machine found, ranked, and which were worked on.
- **Per machine:** states and events, the size of the model (distinct states, bounds used), every property checked, and every probe.
- **Findings:** each confirmed bug with its scenario, shortest trace, failing test and fix. Model errors and accepted behaviors are listed separately.
- **What changed:** the new state type and transition function, the call sites touched, migrations, and behavior changes the user approved.
- **Limits:** the bounds (a pass with two workers says nothing certain about three), what the model leaves out, and anything in the environment you assumed. A passing model verifies the model. It verifies the code only as far as the model matches it.
- **How to rerun:** the exact command and the rerun triggers.
