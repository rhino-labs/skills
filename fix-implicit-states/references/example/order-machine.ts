// Step 2 of the example: the explicit machine that replaces the three fields.
// One status, one pure transition function, and every (state, event) pair decided.
// The new `cancelling` state is the fix for "cancel while the charge is in flight".

export type OrderState =
  | { status: "draft" }
  | { status: "charging" }
  | { status: "cancelling" } // cancel requested; waiting for the charge to settle
  | { status: "paid" }
  | { status: "cancelled" };

export type OrderEvent =
  | { type: "submit" }
  | { type: "paymentSucceeded" }
  | { type: "paymentFailed" }
  | { type: "cancel" };

export const initialOrder: OrderState = { status: "draft" };

export const transition = (state: OrderState, event: OrderEvent): OrderState => {
  switch (state.status) {
    case "draft":
      if (event.type === "submit") return { status: "charging" };
      if (event.type === "cancel") return { status: "cancelled" };
      return state;
    case "charging":
      if (event.type === "paymentSucceeded") return { status: "paid" };
      if (event.type === "paymentFailed") return { status: "draft" };
      if (event.type === "cancel") return { status: "cancelling" };
      return state; // a second submit is ignored: no double charge
    case "cancelling":
      if (event.type === "paymentSucceeded") return { status: "paid" };
      if (event.type === "paymentFailed") return { status: "cancelled" };
      return state;
    case "paid":
    case "cancelled":
      return state;
  }
};
