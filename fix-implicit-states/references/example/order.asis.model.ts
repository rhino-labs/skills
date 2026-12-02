// Step 1 of the example: the AS-IS model of an order lifecycle that lives in three fields
// (isSubmitting, paidAt, cancelledAt) written by four handlers in src/orders/service.ts.
//
// One variable per field the code branches on. One action per code path that writes them.
// Each guard is copied from the code, not from what the code is meant to do.
//
//   node scripts/check.mjs references/example/order.asis.model.ts
//
// finds two bugs: a double charge (submit twice) and an order that is both paid and
// cancelled (cancel while the charge is in flight).

const MAX_ATTEMPTS = 2; // model-only bound. The code has no limit.

interface Model {
  paidAt: boolean;
}

let submitting = false; // order.isSubmitting         service.ts:41
let paidAt = false; // order.paidAt !== null          service.ts:88
let cancelledAt = false; // order.cancelledAt !== null  service.ts:112
let inFlight = 0; // environment: charges sent whose webhook hasn't arrived
let attempts = 0; // model-only counter that keeps the state space finite

// submitOrder(), service.ts:38. The code only checks cancelledAt.
export const submit = () => {
  if (cancelledAt || attempts >= MAX_ATTEMPTS) return;
  submitting = true;
  inFlight += 1;
  attempts += 1;
};

// onPaymentSucceeded() webhook, service.ts:85. No guard in the code.
/** @fair */
export const paymentSucceeded = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  paidAt = true;
  submitting = false;
};

// onPaymentFailed() webhook, service.ts:97.
/** @fair */
export const paymentFailed = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  submitting = false;
};

// cancelOrder(), service.ts:110. The code only checks paidAt.
export const cancel = () => {
  if (paidAt || cancelledAt) return;
  cancelledAt = true;
  submitting = false;
};

// States where the order is finished on purpose. Anything else with no enabled action
// is a deadlock.
/** @terminating */
export const finished = () => (paidAt || cancelledAt) && inFlight === 0;

// Invariants: field combinations that must never exist.
export const notPaidAndCancelled = () => !(paidAt && cancelledAt);
export const noDoubleCharge = () => inFlight <= 1;
export const submittingMeansInFlight = () => !submitting || inFlight > 0;

// Transition rule: paid is final.
/** @always */
export const paidIsFinal = (before: Model) => !before.paidAt || paidAt;

// Liveness: the spinner always goes away.
const notSubmitting = () => !submitting;
/** @leadsTo notSubmitting */
export const submittingResolves = () => submitting;

// Probes: each claims a state is never reached and must FAIL.
export const probePaid = () => !paidAt;
export const probeCancelled = () => !cancelledAt;
