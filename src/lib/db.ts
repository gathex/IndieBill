import "server-only";
import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@prisma/client";
import ws from "ws";

if (typeof window !== "undefined") {
  throw new Error("src/lib/db.ts is server-only and cannot be imported in client code.");
}

const READ_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

const PRE_CONNECT_ERROR_PATTERNS = [
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "getaddrinfo",
  "WebSocket",
  "Error connecting to database",
  "Can't reach database server",
  "fetch failed",
];

const DB_UNAVAILABLE_PATTERNS = [
  ...PRE_CONNECT_ERROR_PATTERNS,
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "Connection terminated",
  "Socket closed",
  "PrismaClientInitializationError",
];

const RETRY_DELAYS_MS = [150, 350] as const;

function collectErrorDetails(error: unknown, depth = 0): string[] {
  if (error == null || depth > 4) return [];
  if (typeof error === "string") return [error];
  if (error instanceof Error) {
    const parts: string[] = [];
    if (error.name) parts.push(error.name);
    if (error.message && error.message !== "[object Object]") {
      parts.push(error.message);
    }
    const withCode = error as Error & {
      code?: unknown;
      cause?: unknown;
      sourceError?: unknown;
      errorCode?: unknown;
    };
    if (typeof withCode.code === "string" && withCode.code) parts.push(withCode.code);
    if (typeof withCode.errorCode === "string" && withCode.errorCode) {
      parts.push(withCode.errorCode);
    }
    if (withCode.cause) parts.push(...collectErrorDetails(withCode.cause, depth + 1));
    if (withCode.sourceError) {
      parts.push(...collectErrorDetails(withCode.sourceError, depth + 1));
    }
    return parts;
  }
  if (typeof error === "object") {
    const record = error as {
      message?: unknown;
      error?: unknown;
      sourceError?: unknown;
      cause?: unknown;
      code?: unknown;
      type?: unknown;
    };
    const parts: string[] = [];
    if (typeof record.message === "string" && record.message && record.message !== "[object Object]") {
      parts.push(record.message);
    }
    if (typeof record.code === "string" && record.code) {
      parts.push(record.code);
    }
    if (record.error) parts.push(...collectErrorDetails(record.error, depth + 1));
    if (record.sourceError) parts.push(...collectErrorDetails(record.sourceError, depth + 1));
    if (record.cause) parts.push(...collectErrorDetails(record.cause, depth + 1));
    if (parts.length === 0 && typeof record.type === "string" && record.type) {
      parts.push(`WebSocket ${record.type} event`);
    }
    return parts;
  }
  return [String(error)];
}

/**
 * Formats any Prisma, Neon, or WebSocket `ErrorEvent` failure into a readable message.
 */
export function formatDbError(error: unknown): string {
  const details = collectErrorDetails(error).filter(Boolean);
  if (details.length > 0) {
    // Prefer the most informative message segment rather than generic wrapper names.
    const preferred =
      details.find(
        (d) =>
          d.includes(" ") &&
          d !== "Error" &&
          d !== "NeonDbError" &&
          d !== "PrismaClientInitializationError",
      ) ?? details[0];
    return preferred;
  }
  return "Unknown database error";
}

/**
 * Ensures any non-`Error` rejection (such as a `ws` `ErrorEvent`) becomes a real `Error`.
 */
export function normalizeDbError(error: unknown): Error {
  if (error instanceof Error && error.message && error.message !== "[object Object]") {
    return error;
  }
  const normalized = new Error(formatDbError(error), { cause: error });
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") {
      (normalized as Error & { code?: string }).code = code;
    }
  }
  return normalized;
}

/**
 * Returns true if the error indicates the database could not be reached.
 */
export function isDbUnavailableError(error: unknown): boolean {
  const haystack = collectErrorDetails(error).join(" | ");
  if (!haystack) return false;
  return DB_UNAVAILABLE_PATTERNS.some((pattern) => haystack.includes(pattern));
}

function shouldRetryOperation(error: unknown, operation: string): boolean {
  const haystack = collectErrorDetails(error).join(" | ");
  if (!haystack) return false;
  if (READ_OPERATIONS.has(operation)) {
    return DB_UNAVAILABLE_PATTERNS.some((pattern) => haystack.includes(pattern));
  }
  return PRE_CONNECT_ERROR_PATTERNS.some((pattern) => haystack.includes(pattern));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Missing required DATABASE_URL environment variable for Neon Prisma adapter.",
    );
  }

  // Configure WebSocket constructor for Neon serverless driver in Node.js runtimes
  if (
    typeof WebSocket === "undefined" ||
    (typeof process !== "undefined" && Boolean(process.versions?.node))
  ) {
    neonConfig.webSocketConstructor = ws;
  }

  const adapter = new PrismaNeon({ connectionString });
  const baseClient = new PrismaClient({ adapter });

  const extended = baseClient.$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          let attempt = 0;
          while (true) {
            try {
              return await query(args);
            } catch (error) {
              if (
                attempt < RETRY_DELAYS_MS.length &&
                shouldRetryOperation(error, operation)
              ) {
                await sleep(RETRY_DELAYS_MS[attempt]);
                attempt += 1;
                continue;
              }
              throw normalizeDbError(error);
            }
          }
        },
      },
    },
  });

  Object.defineProperty(extended, RESILIENT_MARKER, {
    value: true,
    enumerable: false,
  });

  return extended;
}

const RESILIENT_MARKER = Symbol.for("indiebill.prisma.resilient");

type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as unknown as {
  prisma?: ExtendedPrismaClient & { [RESILIENT_MARKER]?: boolean };
};

export const prisma: ExtendedPrismaClient =
  globalForPrisma.prisma?.[RESILIENT_MARKER]
    ? globalForPrisma.prisma
    : createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
