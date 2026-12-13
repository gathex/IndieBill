export const INVOICE_STATUSES = [
  "DRAFT",
  "SENT",
  "PARTIAL",
  "PAID",
  "OVERDUE",
] as const;

export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
