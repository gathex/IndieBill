import { prisma } from "@/lib/db";

/**
 * Default admin emails always granted platform admin access unless explicitly
 * superseded, merged with any comma-separated entries in `process.env.ADMIN_EMAILS`.
 */
export const DEFAULT_ADMIN_EMAILS = [
  "kesavkumarthamburaj@gmail.com",
  "gathexcorp@gmail.com",
] as const;

function stripQuotesAndTrim(value: string): string {
  return value.trim().replace(/^["']+|["']+$/g, "").trim();
}

/**
 * Normalizes an email string for case-insensitive comparison.
 */
export function normalizeAdminEmail(email?: string | null): string {
  return email ? stripQuotesAndTrim(email).toLowerCase() : "";
}

/**
 * Parses `process.env.ADMIN_EMAILS` (comma-separated) into normalized lowercase emails,
 * merged with `DEFAULT_ADMIN_EMAILS` so built-in admins and env-configured admins are
 * both preserved without duplicates.
 */
export function getAdminEmails(): string[] {
  const raw = stripQuotesAndTrim(process.env.ADMIN_EMAILS ?? "");
  const envEmails = raw
    ? raw
        .split(",")
        .map((entry) => stripQuotesAndTrim(entry).toLowerCase())
        .filter(Boolean)
    : [];

  return Array.from(new Set([...DEFAULT_ADMIN_EMAILS, ...envEmails]));
}

/**
 * Returns true if the given email matches the configured or default admin allowlist.
 */
export function isAdminEmail(email?: string | null): boolean {
  const normalized = normalizeAdminEmail(email);
  if (!normalized) return false;
  return getAdminEmails().includes(normalized);
}

/**
 * Checks whether a user should be granted admin access via either Prisma flags
 * (`role === "ADMIN"` / `isAdmin === true`) or the `ADMIN_EMAILS` allowlist.
 */
export function isAdminUser(user?: {
  email?: string | null;
  role?: string | null;
  isAdmin?: boolean | null;
} | null): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  if (user.role?.trim().toUpperCase() === "ADMIN") return true;
  return isAdminEmail(user.email);
}

/**
 * Syncs `role: "ADMIN"` and `isAdmin: true` in Prisma whenever a user's email
 * matches `ADMIN_EMAILS` (including defaults). Existing DB admins whose emails
 * are not in `ADMIN_EMAILS` retain their existing access untouched.
 */
export async function syncUserAdminAccess(user: {
  id: string;
  email?: string | null;
  role?: string | null;
  isAdmin?: boolean | null;
}): Promise<{ role: string; isAdmin: boolean }> {
  const emailMatch = isAdminEmail(user.email);
  const currentIsAdmin = Boolean(user.isAdmin);
  const currentRole = user.role?.trim().toUpperCase() || "USER";

  if (emailMatch && (currentRole !== "ADMIN" || !currentIsAdmin)) {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: "ADMIN", isAdmin: true },
      select: { role: true, isAdmin: true },
    });
    return { role: updated.role, isAdmin: updated.isAdmin };
  }

  // Normalize partial DB admin flags cleanly if one was set without the other.
  if (currentIsAdmin && currentRole !== "ADMIN") {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: "ADMIN" },
      select: { role: true, isAdmin: true },
    });
    return { role: updated.role, isAdmin: updated.isAdmin };
  }
  if (currentRole === "ADMIN" && !currentIsAdmin) {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { isAdmin: true },
      select: { role: true, isAdmin: true },
    });
    return { role: updated.role, isAdmin: updated.isAdmin };
  }

  return {
    role: currentRole === "ADMIN" ? "ADMIN" : user.role || "USER",
    isAdmin: currentIsAdmin || currentRole === "ADMIN",
  };
}

/**
 * Promotes any existing database users whose email matches `getAdminEmails()`
 * to `role: "ADMIN"` and `isAdmin: true`.
 */
export async function syncAllConfiguredAdminsInDb(): Promise<number> {
  const adminEmails = getAdminEmails();
  if (adminEmails.length === 0) return 0;

  const result = await prisma.user.updateMany({
    where: {
      OR: adminEmails.map((email) => ({
        email: { equals: email, mode: "insensitive" },
      })),
      AND: [
        {
          OR: [{ isAdmin: false }, { role: { not: "ADMIN" } }],
        },
      ],
    },
    data: { role: "ADMIN", isAdmin: true },
  });

  return result.count;
}
