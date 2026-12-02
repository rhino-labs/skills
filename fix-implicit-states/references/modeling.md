# Modeling and checking

## Contents

- The checker
- A TypeScript model
- What the environment must be allowed to do
- Properties
- Probes and other proof that the model isn't empty
- Bounds
- Reading the output
- A TLA+ model, for other languages
- Limits of the tool

## The checker

[`tla`](https://github.com/aidenybai/tla-ts) is a TLA+ model checker written in TypeScript. It reimplements TLC, takes TLC's options and prints TLC's output, and it also compiles a TypeScript file to TLA+ and checks that. It runs on Node. Nothing here needs Java.

```bash
node scripts/check.mjs order.model.ts     # TypeScript model
node scripts/check.mjs Order.tla          # TLA+ spec, reads Order.cfg beside it
```

`check.mjs` checks npm for the newest `tla` release before every run and prints the version it used on the first line of its output:

- **No `tla` in the project:** it runs the newest release through `npx`.
- **`tla` installed in the project:** it runs the installed one. If a newer release exists it prints `UPDATE AVAILABLE` with the command. Run that update (it changes `package.json` and the lockfile, so mention it to the user), then rerun the check. If a result changes after an update, say so in the report.
- **`TLA_VERSION=x.y.z`** pins a version and skips the lookup. Offline, it falls back to the last release the script was tested with.

It runs with `-continue`, so one run explores the whole state space and reports every violated property. It prints the first trace found for each property, which is a shortest one because the search is breadth-first, and it counts the rest. Exit status: `0` clean, `1` findings, `2` the checker itself failed.

To run the tool directly: `npx tla order.model.ts -noGenerateSpecTE`. Without `-noGenerateSpecTE` it writes `*_TTrace_*.tla` and `.bin` files next to the model on every violation. Without `-continue` it stops at the first violation. Exit codes follow TLC: `0` success, `11` deadlock, `12` safety violation, `13` liveness violation.

The package is young (0.0.x) and releases often, which is why the script looks for updates each time. Install it in the project (`npm i -D tla`) once the model is committed, so a CI run uses a known version. See "Limits of the tool".

## A TypeScript model

A model is one module. The checker reads it by these rules, all tested with `tla` 0.0.10:

| In the file | Meaning |
| --- | --- |
| Module-level `let` | A state variable. Its initializer is the initial state. Booleans, numbers, strings, `null`, plain objects, arrays, `Set` and `Map` work. |
| Module-level `const` | A constant. Use it for bounds. |
| Exported function that assigns state | An action. The checker tries every action in every reachable state. |
| A parameter with a finite type (`tab: "a" \| "b"`) | The action is tried once per value. This is how to model two users, two tabs or two workers. |
| `return` before any assignment | A guard. The action is disabled in that state. |
| Exported function with no parameters that returns a boolean | An invariant. It must hold in every reachable state. |
| Function that isn't exported | A helper. Not an action and not checked. |

An action that runs to the end without changing anything still counts as enabled, which hides deadlocks. Always `return` early when the action doesn't apply, including when a transition function hands back the same state:

```ts
export const cancel = () => {
  const next = transition(order, { type: "cancel" });
  if (next === order) return; // disabled here, not a silent self-loop
  order = next;
};
```

JSDoc tags on exported functions add the rest:

| Tag | On | Meaning |
| --- | --- | --- |
| `/** @fair */` | an action | Weak fairness: if the action stays enabled, it eventually happens. Use it for things the world guarantees (a response or a timeout arrives). Never for things a user may or may not do. |
| `/** @strongFair */` | an action | Strong fairness: it eventually happens even if it is only enabled now and then. |
| `/** @terminating */` | a boolean function | The states where the machine is finished on purpose. They aren't deadlocks. Deadlock checking stays on everywhere else. |
| `/** @always */` | a boolean function with one parameter | A rule about every step. The parameter is the state before the step, typed as an interface whose fields are the state variables. The module's variables hold the state after it. |
| `/** @leadsTo target */` | a boolean function | Whenever this holds, `target` (another function in the file, exported or not) eventually holds. |
| `/** @eventually */`, `/** @alwaysEventually */`, `/** @eventuallyAlways */` | a boolean function | `<>P`, `[]<>P`, `<>[]P`. |

`references/example/order.asis.model.ts` uses each of the common ones.

The model can import other modules, including the project's real code. That is the point of Phase 6: after the refactor, `order.model.ts` imports `transition` from the real machine and the checker explores the real function. Imports follow Node's rules: write the file extension (`./order-machine.ts`), and see the ES module note under "Limits of the tool". Only import pure code. A module that touches the network, the DOM, timers or a database at load time doesn't belong in a model.

For the as-is model there is usually nothing pure to import, because the logic is tangled into handlers. Copy the guards and writes by hand, and cite `file:line` in a comment on each action so a reader can compare.

## What the environment must be allowed to do

Most bugs come from an event arriving in a state the author didn't picture. The model finds them only if the event is allowed. For each action, the guard is what the **code** enforces, never what the UI or the happy path suggests.

**Split every handler at its async gaps.** A handler that sets a flag, awaits a call and then writes the result is two actions (or three), with other actions free to run between them. Model the request in flight as state: a counter, a `Set` of request ids, or a per-actor step.

```ts
let inFlight = new Set<Query>();                // requests sent, response not yet handled
export const type = (q: Query) => { query = q; inFlight.add(q); };
export const respond = (q: Query) => {          // any outstanding response can arrive next
  if (!inFlight.has(q)) return;
  inFlight.delete(q);
  results = q;                                  // the code doesn't check q === query: stale response bug
};
export const showsLatest = () => inFlight.size > 0 || results === query;
```

**Check-then-act across actors.** Give each actor a step and a copy of what it read. The read and the write are separate actions.

```ts
type Worker = "w1" | "w2";
let claimedBy: Worker | null = null;
let ran = new Set<Worker>();
let step = new Map<Worker, "idle" | "read" | "done">([["w1", "idle"], ["w2", "idle"]]);
let sawFree = new Map<Worker, boolean>([["w1", false], ["w2", false]]);

export const read = (w: Worker) => {            // const job = await db.jobs.find(id)
  if (step.get(w) !== "idle") return;
  sawFree.set(w, claimedBy === null);
  step.set(w, "read");
};
export const write = (w: Worker) => {           // if (!job.claimedBy) { claim; run }
  if (step.get(w) !== "read") return;
  if (sawFree.get(w)) { claimedBy = w; ran.add(w); }
  step.set(w, "done");
};
export const jobRunsOnce = () => ran.size <= 1; // violated in 5 states
```

**Events to allow unless the code provably prevents them:**

- The same user action twice (double click, a second tab, a retry after a timeout that actually succeeded).
- Responses in any order, and a response for a request the user has since replaced or cancelled.
- A webhook or queue message delivered twice, late, or before the request that caused it has returned.
- A failure at each call that can fail, and a crash between any two separate writes. Model the crash as an action that resets in-memory state and keeps persisted state.
- A timer firing after the thing it guards has finished.
- Reload, navigate away, unmount, logout or token expiry in the middle of a flow.
- A second actor (user, device, worker, cron run) doing the same thing at the same time.

A UI that disables a button is a guard only if the handler also checks. If the check is in the view and the write is in the handler, model the handler's guard.

## Properties

Write them from the intended rules in Phase 2. Name each for the rule it states, so a violation reads as a sentence.

- **Forbidden combinations** (invariants). `notPaidAndCancelled`, `errorMeansNotLoading`, `atMostOneActiveUpload`. After the refactor many of these become unrepresentable. Keep the ones that relate the machine to its environment (`chargingMeansOneInFlight`).
- **Forbidden transitions** (`@always`). Final states stay final. Counters and versions never go backwards. `shipped` is only reached from `paid`.
- **Things that must resolve** (`@leadsTo`). Every loading state ends. Every accepted job is eventually done or failed. These need `@fair` on the actions the world guarantees. Without it the checker answers "nothing forces the response to arrive", which is true of the model and tells you nothing about the code.
- **No dead ends** (deadlock, on by default). Mark the intended end states `@terminating`. Any other state with no enabled action is a user stuck with no way forward.

A liveness counterexample that ends in `Stuttering` means the machine can sit in that state forever. Decide which it is: the real system has nothing that forces the next step (a bug: add a timeout or a retry), or the model lacks fairness on a step that is guaranteed (fix the model).

## Probes and other proof that the model isn't empty

A model that is too strict passes everything, because it can't reach the states where the bugs are. Prove it gets there.

A **probe** is an invariant named `probe…` that claims a state is never reached. It is supposed to fail:

```ts
export const probePaid = () => order.status !== "paid";
export const probeCancelling = () => order.status !== "cancelling";
```

`check.mjs` reports each probe as `REACHABLE` with the length of the trace, or `UNREACHABLE`, which fails the run. Write one per state of the machine, one per end result, and one for each scenario you expect to matter ("cancelled after a charge was sent"). An unreachable probe means a guard is too strict, a bound is too small, or the code really has a dead state. Find out which.

Also check the size. The script prints the distinct state count and depth. A lifecycle with three flags and an in-flight counter should have tens of states. If it has four, an action is never enabled. If it has millions, a bound is missing.

Then break it on purpose once: remove a guard you believe matters and confirm that a property fails. If nothing fails, the properties don't cover that guard.

## Bounds

The checker needs a finite state space. Anything that can grow needs a bound: retries, queue length, ids, the number of actors.

- Bound with a guard on the action that grows the value (`if (attempts >= MAX_ATTEMPTS) return;`) and a model-only counter. Mark both as model-only in comments, because the code doesn't have them.
- Start at two of everything. Raise one bound at a time to three and confirm the result doesn't change before trusting it.
- Use small finite types for data. Two distinct queries or two item ids are enough to tell "same" from "different". Real values add states and find nothing more.
- A bound can create a false deadlock (everything is exhausted and nothing is enabled). Make sure the `@terminating` function covers the exhausted state, or that some action stays enabled.
- State every bound in the report. A pass is a proof for the bounded model only.

An unbounded model fails with "can't check a model whose states never end" and names the variable that keeps counting.

## Reading the output

```
order.asis.model.ts: 20 distinct states, depth 6

VIOLATED  invariant notPaidAndCancelled  (3 violating states; shortest trace shown)
State 1: <Initial predicate>
/\ submitting = FALSE
...
State 3: <cancel>
/\ cancelledAt = TRUE
/\ inFlight = 1
...
State 4: <paymentSucceeded>
/\ paidAt = TRUE
/\ cancelledAt = TRUE
```

Each state is named for the action that produced it, with its arguments (`<save("b")>`), followed by every variable's value after that action. Read the action names top to bottom: that is the scenario. `Back to state N` or `Stuttering` at the end of a temporal trace is the loop the machine can stay in forever.

`CHECKER ERROR` means the model didn't run: a syntax or type error, a construct the compiler doesn't support, or an unbounded model. Fix the model. It is never a finding about the code.

## A TLA+ model, for other languages

When the codebase isn't TypeScript or JavaScript, write the same model in TLA+. `references/example/Order.tla` and `Order.cfg` are the as-is order model in that form. The structure maps one to one:

| TypeScript model | TLA+ |
| --- | --- |
| module `let` | `VARIABLES`, initial values in `Init` |
| action with early `return` | an action whose first conjuncts are the guard, with `UNCHANGED` for the rest |
| parameter with a finite type | `\E w \in Workers : Write(w)` in `Next` |
| invariant | an operator listed under `INVARIANTS` in the `.cfg` |
| `@always` | `[][P => Q']_vars` under `PROPERTIES` |
| `@leadsTo` | `P ~> Q` under `PROPERTIES` |
| `@fair` | `WF_vars(Action)` conjoined to `Spec` |
| `@terminating` | `Terminated == Finished /\ UNCHANGED vars` as a disjunct of `Next` |
| probe | an invariant named `Probe…` in the `.cfg` |

The module name must match the file name. Add a `TypeOK` invariant that gives each variable's set of values: it catches typos in the model that TLA+ would otherwise accept. Every action must say what happens to every variable, with a primed assignment or `UNCHANGED`.

Since a TLA+ model can't import the real code, keep the two together with a table-driven unit test in the project's language: for every (state, event) pair, the real transition function returns what the spec's action says.

TypeScript projects can use TLA+ too, if the user prefers a spec that isn't tied to the code. The default is the TypeScript model, because importing the real transition function removes the gap between model and code.

## Limits of the tool

Found while testing `tla` 0.0.10. Recheck them if the installed version is newer.

- **Pre-1.0 and changing quickly.** The limits below may be fixed in a newer release, and new ones may appear: when the script reports a version newer than 0.0.10, retest a limit before working around it. If a result looks wrong, reduce the model to a few lines and confirm the behavior before blaming the code under test.
- **A model that imports needs an ES module package.** The checker follows Node's module rules. If the nearest `package.json` above the model or above a file it imports (which may be far up, even in the home folder) lacks `"type": "module"`, a file using `import` stops the run with "fails to load the ES module … as CommonJS" or "reads … as an ES module by its syntax". A model with no imports is unaffected. Options, in order: the project is already ESM (nothing to do); name the model and the machine's file `.mts`; or, with the user's agreement, keep the machine and its model in a small folder with its own `package.json` containing `{"type": "module"}`, as `references/example/` does. If none fits, copy the transition function into the model and add the table-driven conformance test described above.
- **`-coverage` runs out of memory on TypeScript models.** Use probes to find actions that never fire.
- **Passing `-config` with a TypeScript model** makes the traces print in the compiler's internal encoding. Let the tags in the file define the properties.
- **Not every TypeScript construct compiles.** The model is ordinary code, but keep it plain: no classes with hidden state, no I/O, no timers, no randomness. When the compiler rejects something, rewrite it more simply.
- **A model checks interleavings of actions, not timing.** "The response takes longer than the timeout" is modeled as "the timeout action can run before the response action". That is enough for ordering bugs. It says nothing about durations.
