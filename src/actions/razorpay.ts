"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth";
import { getRazorpayClient } from "@/lib/razorpay";
import { getInvoiceBalance } from "@/lib/payments";
import { round2 } from "@/lib/invoices";

export type CreateRazorpayLinkResult =
  | { ok: true; url: string; amount: number; currency: string }
  | { ok: false; error: string };

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND"]);

function extractRazorpayErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const record = err as {
      error?: { description?: unknown; message?: unknown };
      description?: unknown;
      message?: unknown;
    };
    if (typeof record.error?.description === "string" && record.error.description.trim()) {
      return record.error.description.trim();
    }
    if (typeof record.description === "string" && record.description.trim()) {
      return record.description.trim();
    }
    if (typeof record.error?.message === "string" && record.error.message.trim()) {
      return record.error.message.trim();
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
  }
  if (typeof err === "string" && err.trim()) {
    return err.trim();
  }
  return "Failed to create Razorpay payment link.";
}

function toUserFacingRazorpayError(err: unknown): string {
  const rawMessage = extractRazorpayErrorMessage(err);
  if (rawMessage.toLowerCase().includes("amount exceeds maximum amount allowed")) {
    return "Invoice amount exceeds Razorpay's maximum single-payment limit. Lower the amount or collect payment in installments.";
  }
  return rawMessage;
}

export async function createRazorpayPaymentLink(
  invoiceId: string,
  customAmount?: number,
): Promise<CreateRazorpayLinkResult> {
  const userId = await requireUserId();

  const { client: razorpay, error: configError } = getRazorpayClient();
  if (!razorpay || configError) {
    return {
      ok: false,
      error:
        configError || "Razorpay is not configured. Missing API keys in environment.",
    };
  }

  // Enforce ownership
  let invoice;
  try {
    invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, userId },
      include: {
        client: true,
        payments: true,
        user: { select: { currency: true } },
      },
    });
  } catch (err) {
    unstable_rethrow(err);
    console.error("[Razorpay] Failed to load invoice:", { invoiceId, err });
    return {
      ok: false,
      error: "Unable to load invoice details right now. Please try again.",
    };
  }

  if (!invoice) {
    return { ok: false, error: "Invoice not found or access denied." };
  }

  // Invoice totals and payments are stored in major currency units (Float, e.g. INR rupees).
  const invoiceTotalRupees = round2(invoice.total);
  const amountDueRupees = getInvoiceBalance(invoice.total, invoice.payments);
  if (amountDueRupees <= 0) {
    return { ok: false, error: "This invoice is already paid in full." };
  }

  let chargeAmountRupees = amountDueRupees;
  if (customAmount !== undefined) {
    const parsedCustomAmount = round2(Number(customAmount));
    if (!Number.isFinite(parsedCustomAmount) || parsedCustomAmount < 1) {
      return {
        ok: false,
        error: "Custom payment amount must be at least 1.",
      };
    }
    if (parsedCustomAmount > amountDueRupees) {
      return {
        ok: false,
        error: `Custom payment amount cannot exceed the remaining balance due (${amountDueRupees}).`,
      };
    }
    chargeAmountRupees = parsedCustomAmount;
  }

  const currency = invoice.user?.currency?.trim().toUpperCase() || "INR";
  const multiplier = ZERO_DECIMAL_CURRENCIES.has(currency) ? 1 : 100;
  // Convert major units to smallest currency unit (paise for INR) strictly once.
  const razorpayAmountPaise = Math.round(chargeAmountRupees * multiplier);

  if (!Number.isFinite(razorpayAmountPaise) || razorpayAmountPaise < multiplier) {
    return {
      ok: false,
      error: "Payment amount is too small for a Razorpay payment link.",
    };
  }

  console.info("[Razorpay] Creating payment link:", {
    invoiceId: invoice.id,
    currency,
    invoiceTotalRupees,
    amountDueRupees,
    chargeAmountRupees,
    razorpayAmountPaise,
  });

  try {
    const isInstallment = chargeAmountRupees < amountDueRupees;
    const paymentLink = await razorpay.paymentLink.create({
      amount: razorpayAmountPaise,
      currency,
      accept_partial: false,
      description: isInstallment
        ? `Invoice ${invoice.number} (Installment)`
        : `Invoice ${invoice.number}`,
      customer: {
        name: invoice.client.name,
        email: invoice.client.email,
        ...(invoice.client.phone ? { contact: invoice.client.phone } : {}),
      },
      notify: {
        sms: false,
        email: false,
      },
      reminder_enable: false,
      notes: {
        invoiceId: invoice.id,
        userId,
        chargeAmount: String(chargeAmountRupees),
      },
    });

    const shortUrl = paymentLink.short_url;
    const linkId = paymentLink.id;

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        razorpayPaymentLinkId: linkId,
        razorpayPaymentLinkUrl: shortUrl,
      },
    });

    revalidatePath("/dashboard");
    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath(`/invoices/${invoiceId}/preview`);

    return {
      ok: true,
      url: shortUrl,
      amount: chargeAmountRupees,
      currency,
    };
  } catch (err) {
    unstable_rethrow(err);
    console.error("[Razorpay] Failed to create payment link:", {
      invoiceId: invoice.id,
      currency,
      invoiceTotalRupees,
      amountDueRupees,
      chargeAmountRupees,
      razorpayAmountPaise,
      err,
    });
    return {
      ok: false,
      error: toUserFacingRazorpayError(err),
    };
  }
}
