export const PAYMENT_METHODS = [
  "MANUAL",
  "BANK_TRANSFER",
  "CASH",
  "CHECK",
  "RAZORPAY",
  "OTHER",
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  MANUAL: "Manual",
  BANK_TRANSFER: "Bank transfer",
  CASH: "Cash",
  CHECK: "Check",
  RAZORPAY: "Online (Razorpay)",
  OTHER: "Other",
};

export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID";
