export const EXPENSE_CATEGORIES = [
  "Software",
  "Hardware",
  "Travel",
  "Office",
  "Marketing",
  "Subcontractor",
  "Utilities",
  "Other",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_PAYMENT_METHODS = [
  "Card",
  "Bank Transfer",
  "UPI",
  "Cash",
  "Other",
] as const;

export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];
