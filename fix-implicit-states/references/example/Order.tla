------------------------------- MODULE Order -------------------------------
\* As-is model of the order lifecycle in src/orders/service.ts, for a codebase that isn't
\* TypeScript. One variable per field the code branches on. One action per code path that
\* writes them. Same model as order.asis.model.ts.
EXTENDS Naturals, FiniteSets

CONSTANTS MaxAttempts      \* bound on payment attempts; the code has no limit

VARIABLES
    submitting,   \* order.isSubmitting                  (service.ts:41)
    paidAt,       \* order.paidAt != null                (service.ts:88)
    cancelledAt,  \* order.cancelledAt != null           (service.ts:112)
    inFlight,     \* charge requests sent, webhook not yet handled
    attempts      \* model-only counter that keeps the state space finite

vars == <<submitting, paidAt, cancelledAt, inFlight, attempts>>

TypeOK ==
    /\ submitting \in BOOLEAN
    /\ paidAt \in BOOLEAN
    /\ cancelledAt \in BOOLEAN
    /\ inFlight \in 0..MaxAttempts
    /\ attempts \in 0..MaxAttempts

Init ==
    /\ submitting = FALSE
    /\ paidAt = FALSE
    /\ cancelledAt = FALSE
    /\ inFlight = 0
    /\ attempts = 0

\* submitOrder(), service.ts:38. Guard copied from the code: only checks cancelledAt.
Submit ==
    /\ ~cancelledAt
    /\ attempts < MaxAttempts
    /\ submitting' = TRUE
    /\ inFlight' = inFlight + 1
    /\ attempts' = attempts + 1
    /\ UNCHANGED <<paidAt, cancelledAt>>

\* onPaymentSucceeded() webhook, service.ts:85. No guard in the code.
PaymentSucceeded ==
    /\ inFlight > 0
    /\ inFlight' = inFlight - 1
    /\ paidAt' = TRUE
    /\ submitting' = FALSE
    /\ UNCHANGED <<cancelledAt, attempts>>

\* onPaymentFailed() webhook, service.ts:97.
PaymentFailed ==
    /\ inFlight > 0
    /\ inFlight' = inFlight - 1
    /\ submitting' = FALSE
    /\ UNCHANGED <<paidAt, cancelledAt, attempts>>

\* cancelOrder(), service.ts:110. Guard copied from the code: only checks paidAt.
Cancel ==
    /\ ~paidAt
    /\ ~cancelledAt
    /\ cancelledAt' = TRUE
    /\ submitting' = FALSE
    /\ UNCHANGED <<paidAt, inFlight, attempts>>

\* States where the code is finished on purpose. Without this, TLC reports them
\* as deadlocks and a real stuck state would be hidden among them.
Terminated ==
    /\ (paidAt \/ cancelledAt)
    /\ inFlight = 0
    /\ UNCHANGED vars

Next == Submit \/ PaymentSucceeded \/ PaymentFailed \/ Cancel \/ Terminated

\* Weak fairness on the webhooks: a sent charge is eventually answered.
Spec == Init /\ [][Next]_vars /\ WF_vars(PaymentSucceeded \/ PaymentFailed)

----------------------------------------------------------------------------
\* Safety: flag combinations that must never exist.
NotPaidAndCancelled == ~(paidAt /\ cancelledAt)
NoDoubleCharge      == inFlight <= 1
SubmittingMeansInFlight == submitting => inFlight > 0

\* Safety on transitions: paid is final.
PaidIsFinal == [][paidAt => paidAt']_vars

\* Liveness: the spinner always goes away.
SubmittingResolves == submitting ~> ~submitting

\* Reachability probes. Each claims a state is never reached and SHOULD be violated:
\* the trace that breaks it proves the model gets there. check.mjs treats every
\* property named Probe* this way.
ProbePaid      == ~paidAt
ProbeCancelled == ~cancelledAt
=============================================================================
