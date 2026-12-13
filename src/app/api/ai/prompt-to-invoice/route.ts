import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { isValidCurrencyCode } from "@/lib/locale-data";

export const runtime = "nodejs";

const DEFAULT_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-2.5-flash-lite",
] as const;

const requestSchema = z.object({
  kind: z.enum(["invoice", "quotation"]).default("invoice"),
  prompt: z
    .string()
    .trim()
    .min(1, "Please enter a prompt describing the invoice.")
    .max(1500, "Prompt is too long. Keep it under 1500 characters."),
  today: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const aiItemSchema = z.object({
  description: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" ? v.trim() : "")),
  quantity: z.coerce
    .number()
    .catch(1)
    .transform((v) => (Number.isFinite(v) && v > 0 ? v : 1)),
  rate: z.coerce
    .number()
    .catch(0)
    .transform((v) => (Number.isFinite(v) && v >= 0 ? v : 0))
    .nullable(),
  taxRate: z.coerce
    .number()
    .catch(0)
    .transform((v) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0)),
  unit: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : null)),
});

const aiInvoiceResponseSchema = z.object({
  matchedClientId: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : null)),
  clientName: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : null)),
  currency: z
    .string()
    .nullish()
    .transform((v) => {
      const code = typeof v === "string" ? v.trim().toUpperCase() : "";
      return code.length === 3 ? code : "INR";
    }),
  issueDate: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" ? v.trim() : "")),
  dueDate: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" ? v.trim() : "")),
  items: z.array(aiItemSchema).default([]),
  discountPercent: z.coerce
    .number()
    .catch(0)
    .transform((v) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0)),
  notes: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : null)),
});

const GEMINI_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: [
    "matchedClientId",
    "clientName",
    "currency",
    "issueDate",
    "dueDate",
    "items",
    "discountPercent",
    "notes",
  ],
  properties: {
    matchedClientId: {
      type: Type.STRING,
      nullable: true,
      description:
        "Exact client id from existingClients if matched, otherwise null.",
    },
    clientName: {
      type: Type.STRING,
      nullable: true,
      description:
        "Client or business name extracted from the prompt, or null if omitted.",
    },
    currency: {
      type: Type.STRING,
      description:
        "3-letter ISO 4217 currency code (e.g. INR, USD, EUR, GBP). Default to user's defaultCurrency (INR).",
    },
    issueDate: {
      type: Type.STRING,
      description: "Invoice issue date in YYYY-MM-DD format. Default to today.",
    },
    dueDate: {
      type: Type.STRING,
      description:
        "Payment due date for invoices or validity end date for quotations. Follow the document-specific date instructions.",
    },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["description", "quantity", "rate", "taxRate", "unit"],
        properties: {
          description: {
            type: Type.STRING,
            description: "Clear line item description or service name.",
          },
          quantity: {
            type: Type.NUMBER,
            description: "Positive quantity (default 1 if omitted).",
          },
          rate: {
            nullable: true,
            type: Type.NUMBER,
            description:
              "Per-unit rate as a number, or null if no price is given. For '₹15,000 for 3 mockups', quantity=3 and rate=5000 so quantity*rate=15000.",
          },
          taxRate: {
            type: Type.NUMBER,
            description:
              "Tax/GST percentage such as 18 for '18% GST'. Default 0 if not mentioned.",
          },
          unit: {
            type: Type.STRING,
            nullable: true,
            description:
              "Short unit label such as 'hr', 'day', 'project', 'mockup', or null.",
          },
        },
      },
    },
    discountPercent: {
      type: Type.NUMBER,
      description: "Invoice-level discount percentage (0-100). Default 0.",
    },
    notes: {
      type: Type.STRING,
      nullable: true,
      description: "Payment terms or notes extracted from the prompt, or null.",
    },
  },
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function stripJsonCodeFences(rawText: string): string {
  return rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function extractReadableError(err: unknown): string {
  if (!(err instanceof Error)) {
    return "Failed to generate invoice draft";
  }

  const raw = err.message?.trim() || "Failed to generate invoice draft";
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
      const nested = parsed?.error?.message || parsed?.message;
      if (nested) return nested;
    } catch {
      // Keep raw message if not valid JSON
    }
  }
  return raw;
}

function isModelNotFoundError(err: unknown): boolean {
  const status =
    err && typeof err === "object" && "status" in err
      ? (err as { status?: unknown }).status
      : undefined;
  const msg = err instanceof Error ? err.message : "";
  return (
    status === 404 ||
    /NOT_FOUND|no longer available|is not found for API version/i.test(msg)
  );
}

function resolveMatchedClientId(
  aiClientName: string | null | undefined,
  clients: Array<{ id: string; name: string; company: string | null }>,
): string | null {

  const candidate = aiClientName?.trim().toLowerCase();
  if (!candidate) return null;

  const exact = clients.filter(
    (c) =>
      c.name.trim().toLowerCase() === candidate ||
      (c.company && c.company.trim().toLowerCase() === candidate),
  );
  if (exact.length) return exact.length === 1 ? exact[0].id : null;

  const partialMatches = clients.filter(
    (c) =>
      c.name.toLowerCase().includes(candidate) ||
      candidate.includes(c.name.toLowerCase()) ||
      (c.company &&
        (c.company.toLowerCase().includes(candidate) ||
          candidate.includes(c.company.toLowerCase()))),
  );
  return partialMatches.length === 1 ? partialMatches[0].id : null;
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server." },
      { status: 500 },
    );
  }

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsedInput = requestSchema.safeParse(body);
  if (!parsedInput.success) {
    const firstIssue = parsedInput.error.issues[0]?.message;
    return NextResponse.json(
      { error: firstIssue || "Prompt is required." },
      { status: 400 },
    );
  }

  const todayIso =
    parsedInput.data.today && isValidIsoDate(parsedInput.data.today)
      ? parsedInput.data.today
      : new Date().toISOString().slice(0, 10);

  try {
    const [clients, user] = await Promise.all([
      prisma.client.findMany({
        where: { userId },
        select: { id: true, name: true, company: true },
        orderBy: { name: "asc" },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { currency: true, defaultGstRate: true },
      }),
    ]);

    const defaultCurrency =
      user?.currency && isValidCurrencyCode(user.currency)
        ? user.currency
        : "INR";

    const clientContext = clients.map((client) => ({
      id: client.id,
      name: client.name,
      company: client.company,
    }));

    const systemInstruction = [
      `Extract a structured ${parsedInput.data.kind} draft. Use null for missing prices. Preserve stated scope, inclusions and terms in notes.`,
      "Prompts may be written in English, Tanglish (Tamil + English mix like 'Ravi ku 15k bill podu', '7 days la due'), or casual Indian freelancer shorthand ('15k' = 15000, '1.5L'/'1.5 lakh' = 150000, 'GST' = taxRate 18 if % omitted and 'with GST' is mentioned, otherwise extract the stated %).",
      `Today's date is ${todayIso}.`,
      `User's default currency is ${defaultCurrency} (always fall back to 'INR' unless user currency or another currency like USD/$/EUR/GBP is specified).`,
      user?.defaultGstRate != null
        ? `User's default GST rate when GST is mentioned without a percentage is ${user.defaultGstRate}%.`
        : "If GST is mentioned without a percentage, default taxRate to 18.",
      `existingClients: ${JSON.stringify(clientContext)}`,
      "Rules:",
      "1. Match client against existingClients by name or company (case-insensitive, partial match when unambiguous). If matched, return matchedClientId and clientName. If no match, set matchedClientId=null and extract clientName if any client/person/company was named.",
      "2. For '₹15,000 for 3 packaging mockups' or '3 mockups 15k total', set quantity=3 and rate=5000 so quantity*rate equals the total 15000. For '3 mockups at 5k each', set quantity=3 and rate=5000.",
      parsedInput.data.kind === "quotation"
        ? "Use today as issueDate unless stated. The dueDate field represents quote validity. Extract an explicit validity period or expiration date, otherwise return an empty string. Keep payment terms in notes."
        : "3. Compute issueDate in YYYY-MM-DD (default today). Compute dueDate in YYYY-MM-DD from phrases like 'due in 7 days', 'Net 15', or explicit dates; default to issueDate + 14 days.",
      "4. Set unit cleanly when applicable (e.g. 'mockup', 'hr', 'project', 'item', 'reel', 'page'), or null.",
      "5. Return only valid JSON conforming to the schema.",
    ].join("\n");

    const ai = new GoogleGenAI({ apiKey });
    const configuredModel = process.env.GEMINI_MODEL?.trim();
    const candidateModels = configuredModel
      ? Array.from(new Set([configuredModel, ...DEFAULT_FALLBACK_MODELS]))
      : [...DEFAULT_FALLBACK_MODELS];

    let responseText: string | undefined;
    let lastError: unknown;

    for (let i = 0; i < candidateModels.length; i += 1) {
      const model = candidateModels[i];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: parsedInput.data.prompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: GEMINI_RESPONSE_SCHEMA,
            temperature: 0.1,
          },
        });
        responseText = response.text;
        lastError = undefined;
        break;
      } catch (err) {
        lastError = err;
        const hasFallback = i < candidateModels.length - 1;
        if (hasFallback && isModelNotFoundError(err)) {
          console.warn(
            `[prompt-to-invoice] Model "${model}" unavailable, falling back to "${candidateModels[i + 1]}".`,
          );
          continue;
        }
        throw err;
      }
    }

    if (lastError) {
      throw lastError;
    }

    const rawText = responseText?.trim();
    if (!rawText) {
      return NextResponse.json(
        { error: "Gemini returned an empty response. Please try rephrasing." },
        { status: 500 },
      );
    }

    const cleanedJsonText = stripJsonCodeFences(rawText);
    const rawJson = JSON.parse(cleanedJsonText) as unknown;

    const validated = aiInvoiceResponseSchema.safeParse(rawJson);
    if (!validated.success) {
      console.error(
        "[prompt-to-invoice] Zod validation error:",
        validated.error.flatten(),
      );
      return NextResponse.json(
        {
          error:
            validated.error.issues[0]?.message ||
            "Could not structure invoice items from that prompt.",
        },
        { status: 400 },
      );
    }

    const data = validated.data;
    const validItems = data.items.filter((item) => item.description.length > 0);
    if (validItems.length === 0) {
      return NextResponse.json(
        {
          error:
            "Could not extract any line items from that prompt. Include at least one service or item description.",
        },
        { status: 400 },
      );
    }

    if (new Set(validItems.map(item => item.taxRate)).size > 1) {
      return NextResponse.json({ error: "This form uses one tax rate. Generate a separate draft for each tax rate." }, { status: 400 });
    }

    const issueDate = isValidIsoDate(data.issueDate) ? data.issueDate : todayIso;
    const dueDate = isValidIsoDate(data.dueDate)
      ? data.dueDate
      : parsedInput.data.kind === "quotation" ? "" : addDaysToIsoDate(issueDate, 14);

    const matchedClientId = resolveMatchedClientId(
      data.clientName,
      clients,
    );

    const resolvedCurrency = isValidCurrencyCode(data.currency)
      ? data.currency
      : defaultCurrency || "INR";

    return NextResponse.json({
      matchedClientId,
      clientName: data.clientName,
      currency: resolvedCurrency,
      issueDate,
      dueDate,
      items: validItems.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        rate: item.rate === null ? null : Math.round(item.rate * 100) / 100,
        taxRate: item.taxRate,
        unit: item.unit,
      })),
      discountPercent: data.discountPercent,
      notes: data.notes,
    });
  } catch (err) {
    console.error("[prompt-to-invoice]", err);
    return NextResponse.json(
      { error: extractReadableError(err) },
      { status: 500 },
    );
  }
}
