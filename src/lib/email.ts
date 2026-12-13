import { MailtrapClient } from "mailtrap";
import { formatCurrency, formatDate } from "./utils";

/**
 * Checks whether email delivery via Mailtrap HTTP API is configured.
 */
export function isEmailConfigured(): boolean {
  return Boolean(process.env.MAILTRAP_API_TOKEN?.trim());
}

interface MailtrapSendConfig {
  client: MailtrapClient;
  from: { name: string; email: string };
  sandboxId?: number;
}

/**
 * Validates Mailtrap env vars and constructs a configured client + sender.
 * Returns null only when MAILTRAP_API_TOKEN is unset (dev skip mode).
 * Throws an explicit configuration error if MAILTRAP_API_TOKEN is set without
 * valid required fields (e.g., EMAIL_FROM for Live sending or valid numeric MAILTRAP_INBOX_ID).
 */
function getMailtrapSendConfig(
  businessName?: string | null,
): MailtrapSendConfig | null {
  const token = process.env.MAILTRAP_API_TOKEN?.trim();
  if (!token) {
    return null;
  }

  const rawInboxId = process.env.MAILTRAP_INBOX_ID?.trim();
  let sandboxId: number | undefined;
  if (rawInboxId) {
    const parsedInboxId = Number(rawInboxId);
    if (!Number.isInteger(parsedInboxId) || parsedInboxId <= 0) {
      throw new Error(
        "Email configuration error: MAILTRAP_INBOX_ID must be a valid positive inbox ID.",
      );
    }
    sandboxId = parsedInboxId;
  }

  const rawEmailFrom = process.env.EMAIL_FROM?.trim();
  if (!sandboxId && !rawEmailFrom) {
    throw new Error(
      "Email configuration error: EMAIL_FROM is not set in .env (required for Mailtrap Live sending, or set MAILTRAP_INBOX_ID for Sandbox testing).",
    );
  }

  const client = new MailtrapClient({
    token,
    ...(sandboxId ? { sandboxId, testInboxId: sandboxId, sandbox: true } : {}),
  });

  return {
    client,
    from: parseSenderAddress(businessName),
    sandboxId,
  };
}

/**
 * Logs full Mailtrap provider error details (including HTTP status & response body
 * from Axios error.cause without leaking tokens) and throws an actionable error message.
 */
function handleMailtrapError(
  error: unknown,
  contextLabel: string,
  meta: { fromEmail: string; sandboxId?: number; fallbackMessage: string },
): never {
  const errObj =
    error && typeof error === "object"
      ? (error as {
          message?: unknown;
          errors?: unknown;
          cause?: {
            response?: { status?: number; data?: unknown };
            config?: { url?: string };
            message?: string;
          };
        })
      : null;

  const status = errObj?.cause?.response?.status;
  const endpoint = errObj?.cause?.config?.url;
  const responseData = errObj?.cause?.response?.data;

  let message = meta.fallbackMessage;
  if (typeof errObj?.message === "string" && errObj.message.trim()) {
    message = errObj.message.trim();
  }
  if (Array.isArray(errObj?.errors) && errObj.errors.length > 0) {
    message = errObj.errors.map(String).join(", ");
  }

  console.error("[Mailtrap API Error]", {
    context: contextLabel,
    status: status ?? null,
    endpoint: endpoint ?? null,
    sandboxId: meta.sandboxId ?? null,
    fromEmail: meta.fromEmail,
    responseData: responseData ?? null,
    message,
  });

  if (status === 401 || /^unauthorized$/i.test(message)) {
    if (meta.sandboxId) {
      throw new Error(
        `Mailtrap Sandbox 401 Unauthorized: check that MAILTRAP_API_TOKEN is valid for Sandbox inbox ${meta.sandboxId}.`,
      );
    }
    throw new Error(
      `Mailtrap Live 401 Unauthorized (${endpoint || "send.api.mailtrap.io"}): MAILTRAP_API_TOKEN was rejected or sender '${meta.fromEmail}' is not authorized. Verify your Live Sending API token & domain in Mailtrap, or set MAILTRAP_INBOX_ID for Sandbox testing.`,
    );
  }

  throw new Error(message);
}

/**
 * Parses EMAIL_FROM into a clean { name, email } object for Mailtrap.
 * Handles "Name <email@domain.com>", bare "email@domain.com", or falls back gracefully.
 */
export function parseSenderAddress(businessName?: string | null): { name: string; email: string } {
  const fromEnv = process.env.EMAIL_FROM?.trim();
  const defaultName = businessName?.trim() || "IndieBill";
  const defaultEmail = "hello@demomailtrap.co";

  if (!fromEnv) {
    return { name: defaultName, email: defaultEmail };
  }

  const startAngle = fromEnv.indexOf("<");
  const endAngle = fromEnv.indexOf(">", startAngle);

  if (startAngle !== -1 && endAngle !== -1) {
    const rawName = fromEnv.substring(0, startAngle).trim().replace(/^["']|["']$/g, "");
    const rawEmail = fromEnv.substring(startAngle + 1, endAngle).trim();
    return {
      name: rawName || defaultName,
      email: rawEmail || defaultEmail,
    };
  }

  if (fromEnv.includes("@")) {
    return {
      name: defaultName,
      email: fromEnv,
    };
  }

  return { name: defaultName, email: defaultEmail };
}

/**
 * Backwards-compatible helper returning a formatted sender string.
 */
export function getSenderAddress(businessName?: string | null): string {
  const { name, email } = parseSenderAddress(businessName);
  return `${name} <${email}>`;
}

interface SendInvoiceEmailParams {
  to: string;
  businessName: string;
  invoiceNumber: string;
  clientName: string;
  amount: number;
  currency?: string;
  locale?: string;
  dueDate?: Date | string | null;
  paymentLink?: string | null;
  shareUrl?: string | null;
  pdf?: { filename: string; content: Buffer };
}

export async function sendInvoiceEmail(
  params: SendInvoiceEmailParams,
): Promise<{ skipped: true } | { id?: string }> {
  const config = getMailtrapSendConfig(params.businessName);
  if (!config) {
    // No email provider configured — skip gracefully in local development.
    return { skipped: true };
  }

  const { client, from, sandboxId } = config;

  const dueDate = params.dueDate
    ? formatDate(
      params.dueDate,
      { year: "numeric", month: "long", day: "numeric" },
      params.locale,
    )
    : null;
  const formattedAmount = formatCurrency(
    params.amount,
    params.currency ?? "INR",
    params.locale ?? "en-IN",
  );

  const invoiceText = [
    `Hi ${params.clientName},`,
    "",
    `You have a new invoice from ${params.businessName || "IndieBill"}.`,
    `Invoice number: ${params.invoiceNumber}`,
    `Amount due: ${formattedAmount}`,
    dueDate ? `Due date: ${dueDate}` : null,
    params.paymentLink ? `Pay online: ${params.paymentLink}` : null,
    params.shareUrl ? `View online: ${params.shareUrl}` : null,
    "",
    "The official invoice PDF is attached to this email.",
    "Thanks for your business!",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  try {
    const response = await client.send({
      from,
      to: [{ email: params.to, name: params.clientName }],
      subject: `Invoice ${params.invoiceNumber} from ${params.businessName || "IndieBill"}`,
      text: invoiceText,
      category: "Invoice",
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; color: #18181b; padding: 24px; line-height: 1.6;">
          <h2 style="margin-top: 0; font-size: 20px; font-weight: 700; color: #09090b;">Hi ${params.clientName},</h2>
          <p style="font-size: 15px; color: #3f3f46;">You have a new invoice from <strong>${params.businessName}</strong>.</p>
          
          <div style="background-color: #f4f4f5; border-radius: 8px; padding: 16px 20px; margin: 20px 0; border: 1px solid #e4e4e7;">
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Invoice number:</strong> ${params.invoiceNumber}</p>
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Amount due:</strong> <span style="font-size: 16px; font-weight: 700; color: #09090b;">${formattedAmount}</span></p>
            ${dueDate ? `<p style="margin: 0; font-size: 14px;"><strong>Due date:</strong> ${dueDate}</p>` : ""}
          </div>

          ${params.paymentLink
          ? `
            <div style="margin: 24px 0;">
              <a href="${params.paymentLink}" style="background-color: #2563eb; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; display: inline-block;">
                Pay Now (${formattedAmount}) →
              </a>
              <p style="font-size: 12px; color: #71717a; margin-top: 8px;">Supports UPI, Credit/Debit Cards, and Netbanking via Razorpay.</p>
            </div>
          `
          : ""
        }

          ${params.shareUrl
          ? `
            <p style="font-size: 14px; color: #52525b; margin: 16px 0;">
              You can also <a href="${params.shareUrl}" style="color: #2563eb; text-decoration: underline;">view the live invoice and UPI payment QR online</a>.
            </p>
          `
          : ""
        }

          <p style="font-size: 13px; color: #71717a; margin-top: 24px;">The official invoice PDF is attached to this email.</p>
          <p style="font-size: 14px; color: #3f3f46; margin-top: 20px;">Thanks for your business!</p>
        </div>
      `,
      attachments: params.pdf
        ? [
            {
              filename: params.pdf.filename,
              content: params.pdf.content.toString("base64"),
              type: "application/pdf",
              disposition: "attachment",
            },
          ]
        : undefined,
    });

    return { id: response.message_ids?.[0] };
  } catch (error: unknown) {
    handleMailtrapError(error, "send-invoice-email", {
      fromEmail: from.email,
      sandboxId,
      fallbackMessage: "Failed to send invoice email via Mailtrap API.",
    });
  }
}

interface SendQuotationEmailParams {
  to: string;
  businessName: string;
  quotationNumber: string;
  clientName: string;
  amount: number;
  currency?: string;
  locale?: string;
  validUntil?: Date | string | null;
  shareUrl?: string | null;
  pdf?: { filename: string; content: Buffer };
}

export async function sendQuotationEmail(
  params: SendQuotationEmailParams,
): Promise<{ skipped: true } | { id?: string }> {
  const config = getMailtrapSendConfig(params.businessName);
  if (!config) {
    return { skipped: true };
  }

  const { client, from, sandboxId } = config;

  const validUntil = params.validUntil
    ? formatDate(
      params.validUntil,
      { year: "numeric", month: "long", day: "numeric" },
      params.locale,
    )
    : null;
  const formattedAmount = formatCurrency(
    params.amount,
    params.currency ?? "INR",
    params.locale ?? "en-IN",
  );

  const quotationText = [
    `Hi ${params.clientName},`,
    "",
    `Please find our quotation from ${params.businessName || "IndieBill"} below.`,
    `Quotation number: ${params.quotationNumber}`,
    `Estimated total: ${formattedAmount}`,
    validUntil ? `Valid until: ${validUntil}` : null,
    params.shareUrl ? `View online: ${params.shareUrl}` : null,
    "",
    "The quotation PDF is attached to this email.",
    "Let us know if you have any questions or would like to proceed!",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  try {
    const response = await client.send({
      from,
      to: [{ email: params.to, name: params.clientName }],
      subject: `Quotation ${params.quotationNumber} from ${params.businessName || "IndieBill"}`,
      text: quotationText,
      category: "Quotation",
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; color: #18181b; padding: 24px; line-height: 1.6;">
          <h2 style="margin-top: 0; font-size: 20px; font-weight: 700; color: #09090b;">Hi ${params.clientName},</h2>
          <p style="font-size: 15px; color: #3f3f46;">Please find our quotation from <strong>${params.businessName}</strong> below.</p>
          
          <div style="background-color: #f4f4f5; border-radius: 8px; padding: 16px 20px; margin: 20px 0; border: 1px solid #e4e4e7;">
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Quotation number:</strong> ${params.quotationNumber}</p>
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Estimated total:</strong> <span style="font-size: 16px; font-weight: 700; color: #09090b;">${formattedAmount}</span></p>
            ${validUntil ? `<p style="margin: 0; font-size: 14px;"><strong>Valid until:</strong> ${validUntil}</p>` : ""}
          </div>

          ${params.shareUrl
          ? `
            <div style="margin: 24px 0;">
              <a href="${params.shareUrl}" style="background-color: #4f46e5; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; display: inline-block;">
                View Quotation Online →
              </a>
            </div>
          `
          : ""
        }

          <p style="font-size: 13px; color: #71717a; margin-top: 24px;">The quotation PDF is attached to this email.</p>
          <p style="font-size: 14px; color: #3f3f46; margin-top: 20px;">Let us know if you have any questions or would like to proceed!</p>
        </div>
      `,
      attachments: params.pdf
        ? [
            {
              filename: params.pdf.filename,
              content: params.pdf.content.toString("base64"),
              type: "application/pdf",
              disposition: "attachment",
            },
          ]
        : undefined,
    });

    return { id: response.message_ids?.[0] };
  } catch (error: unknown) {
    handleMailtrapError(error, "send-quotation-email", {
      fromEmail: from.email,
      sandboxId,
      fallbackMessage: "Failed to send quotation email via Mailtrap API.",
    });
  }
}

export type ReminderType = "BEFORE_DUE" | "ON_DUE" | "OVERDUE" | "MANUAL";

export interface SendReminderEmailParams {
  to: string;
  businessName: string;
  invoiceNumber: string;
  clientName: string;
  balanceDue: number;
  total: number;
  currency?: string;
  locale?: string;
  dueDate?: Date | string | null;
  paymentLink?: string | null;
  shareUrl?: string | null;
  type: ReminderType;
  pdf?: { filename: string; content: Buffer };
}

export async function sendReminderEmail(
  params: SendReminderEmailParams,
): Promise<{ skipped: true } | { id?: string }> {
  const config = getMailtrapSendConfig(params.businessName);
  if (!config) {
    return { skipped: true };
  }

  const { client, from, sandboxId } = config;

  const dueDate = params.dueDate
    ? formatDate(
      params.dueDate,
      { year: "numeric", month: "long", day: "numeric" },
      params.locale,
    )
    : null;
  const formattedBalance = formatCurrency(
    params.balanceDue,
    params.currency ?? "INR",
    params.locale ?? "en-IN",
  );

  let subject = `Payment Reminder: Invoice ${params.invoiceNumber} from ${params.businessName}`;
  let title = "Payment Reminder";
  let message = `This is a friendly reminder that payment for invoice <strong>${params.invoiceNumber}</strong> from <strong>${params.businessName}</strong> is pending.`;

  if (params.type === "BEFORE_DUE") {
    subject = `Upcoming Payment: Invoice ${params.invoiceNumber} from ${params.businessName}`;
    title = "Upcoming Payment Due Soon";
    message = `This is a friendly heads-up that invoice <strong>${params.invoiceNumber}</strong> from <strong>${params.businessName}</strong> ${dueDate ? `is due on <strong>${dueDate}</strong>` : "will be due soon"
      }.`;
  } else if (params.type === "ON_DUE") {
    subject = `Payment Due Today: Invoice ${params.invoiceNumber} from ${params.businessName}`;
    title = "Invoice Due Today";
    message = `This is a gentle reminder that invoice <strong>${params.invoiceNumber}</strong> from <strong>${params.businessName}</strong> is due today.`;
  } else if (params.type === "OVERDUE") {
    subject = `Urgent: Invoice ${params.invoiceNumber} is Overdue — ${params.businessName}`;
    title = "Invoice Payment Overdue";
    message = `Our records indicate that payment for invoice <strong>${params.invoiceNumber}</strong> from <strong>${params.businessName}</strong> ${dueDate ? `was due on <strong>${dueDate}</strong> and ` : ""
      }is now overdue. Please settle this balance at your earliest convenience.`;
  } else if (params.type === "MANUAL") {
    subject = `Follow-up: Invoice ${params.invoiceNumber} from ${params.businessName}`;
    title = "Invoice Payment Follow-up";
    message = `We are following up regarding outstanding invoice <strong>${params.invoiceNumber}</strong> from <strong>${params.businessName}</strong>.`;
  }

  const reminderText = [
    `Hi ${params.clientName},`,
    "",
    `${title}: Invoice ${params.invoiceNumber} from ${params.businessName}.`,
    `Remaining balance: ${formattedBalance}`,
    dueDate ? `Due date: ${dueDate}` : null,
    params.paymentLink ? `Pay outstanding balance: ${params.paymentLink}` : null,
    params.shareUrl ? `View online: ${params.shareUrl}` : null,
    "",
    `Thank you,\n${params.businessName}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  try {
    const response = await client.send({
      from,
      to: [{ email: params.to, name: params.clientName }],
      subject,
      text: reminderText,
      category: "Payment Reminder",
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; color: #18181b; padding: 24px; line-height: 1.6;">
          <h2 style="margin-top: 0; font-size: 20px; font-weight: 700; color: #09090b;">${title}</h2>
          <p style="font-size: 15px; color: #3f3f46;">Hi ${params.clientName},</p>
          <p style="font-size: 15px; color: #3f3f46;">${message}</p>
          
          <div style="background-color: #f4f4f5; border-radius: 8px; padding: 16px 20px; margin: 20px 0; border: 1px solid #e4e4e7;">
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Invoice number:</strong> ${params.invoiceNumber}</p>
            <p style="margin: 0 0 8px 0; font-size: 14px;"><strong>Remaining balance:</strong> <span style="font-size: 16px; font-weight: 700; color: #b91c1c;">${formattedBalance}</span></p>
            ${dueDate ? `<p style="margin: 0; font-size: 14px;"><strong>Due date:</strong> ${dueDate}</p>` : ""}
          </div>

          ${params.paymentLink
          ? `
            <div style="margin: 24px 0;">
              <a href="${params.paymentLink}" style="background-color: #2563eb; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; display: inline-block;">
                Pay Outstanding Balance (${formattedBalance}) →
              </a>
              <p style="font-size: 12px; color: #71717a; margin-top: 8px;">Supports UPI, Credit/Debit Cards, and Netbanking via Razorpay.</p>
            </div>
          `
          : ""
        }

          ${params.shareUrl
          ? `
            <p style="font-size: 14px; color: #52525b; margin: 16px 0;">
              You can also <a href="${params.shareUrl}" style="color: #2563eb; text-decoration: underline;">view the live invoice and UPI payment QR online</a>.
            </p>
          `
          : ""
        }

          <p style="font-size: 13px; color: #71717a; margin-top: 24px;">If you have already made this payment, please disregard this notice.</p>
          <p style="font-size: 14px; color: #3f3f46; margin-top: 20px;">Thank you,<br/>${params.businessName}</p>
        </div>
      `,
      attachments: params.pdf
        ? [
            {
              filename: params.pdf.filename,
              content: params.pdf.content.toString("base64"),
              type: "application/pdf",
              disposition: "attachment",
            },
          ]
        : undefined,
    });

    return { id: response.message_ids?.[0] };
  } catch (error: unknown) {
    handleMailtrapError(error, "send-reminder-email", {
      fromEmail: from.email,
      sandboxId,
      fallbackMessage: "Failed to send payment reminder via Mailtrap API.",
    });
  }
}
