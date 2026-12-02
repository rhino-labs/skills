// Step 3 of the example: the model of the explicit machine. It imports the real
// transition function, so the checker explores the shipped code, not a copy of it.
// The model only adds the environment: who can send which event, and when.
//
//   node scripts/check.mjs references/example/order.model.ts

import { initialOrder, transition, type OrderState } from "./order-machine.ts";

const MAX_CHARGES = 2; // model-only bound

interface Model {
  order: OrderState;
}

let order: OrderState = initialOrder;
let inFlight = 0; // environment: charges sent whose webhook hasn't arrived
let charges = 0; // model-only counter

// The user can press Submit at any time, including twice.
export const submit = () => {
  if (order.status === "paid" || order.status === "cancelled") return;
  const next = transition(order, { type: "submit" });
  if (next === order) return; // the machine ignored it
  if (charges >= MAX_CHARGES) return;
  order = next;
  inFlight += 1; // entering `charging` sends one charge request
  charges += 1;
};

// The user can press Cancel at any time.
export const cancel = () => {
  const next = transition(order, { type: "cancel" });
  if (next === order) return;
  order = next;
};

// The payment provider answers every charge, sooner or later.
/** @fair */
export const paymentSucceeded = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  order = transition(order, { type: "paymentSucceeded" });
};

/** @fair */
export const paymentFailed = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  order = transition(order, { type: "paymentFailed" });
};

const isWaiting = () => order.status === "charging" || order.status === "cancelling";

/** @terminating */
export const finished = () => order.status === "paid" || order.status === "cancelled";

export const noDoubleCharge = () => inFlight <= 1;
export const waitingMeansOneInFlight = () => isWaiting() === (inFlight === 1);

/** @always */
export const paidIsFinal = (before: Model) =>
  before.order.status !== "paid" || order.status === "paid";

/** @always */
export const cancelledIsFinal = (before: Model) =>
  before.order.status !== "cancelled" || order.status === "cancelled";

const settled = () => !isWaiting();
/** @leadsTo settled */
export const waitingResolves = () => isWaiting();

// Probes: one per state, so no state of the machine is dead.
export const probeCharging = () => order.status !== "charging";
export const probeCancelling = () => order.status !== "cancelling";
export const probePaid = () => order.status !== "paid";
export const probeCancelled = () => order.status !== "cancelled";
