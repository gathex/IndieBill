import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import {
  DEFAULT_ADMIN_EMAILS,
  getAdminEmails,
  isAdminEmail,
  isAdminUser,
  syncUserAdminAccess,
} from "@/lib/admin-access";

export {
  DEFAULT_ADMIN_EMAILS,
  getAdminEmails,
  isAdminEmail,
  isAdminUser,
  syncUserAdminAccess,
};

/**
 * Server Component guard for `/admin` pages.
 * Redirects unauthenticated users to `/login` and non-admins (or suspended users) to `/dashboard`.
 * Syncs Prisma `role` / `isAdmin` flags automatically when a user matches `ADMIN_EMAILS`,
 * while preserving existing DB admins (`role === "ADMIN"` or `isAdmin === true`).
 */
export async function requireAdmin() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    redirect("/login");
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      isAdmin: true,
      isSuspended: true,
    },
  });

  if (!dbUser || dbUser.isSuspended) {
    redirect("/dashboard");
  }

  const resolvedEmail = dbUser.email ?? session?.user?.email ?? null;
  const synced = await syncUserAdminAccess({
    id: dbUser.id,
    email: resolvedEmail,
    role: dbUser.role,
    isAdmin: dbUser.isAdmin,
  });

  if (!isAdminUser({ email: resolvedEmail, role: synced.role, isAdmin: synced.isAdmin })) {
    redirect("/dashboard");
  }

  return {
    userId: dbUser.id,
    name: dbUser.name,
    email: dbUser.email,
    image: dbUser.image,
    role: synced.role,
    isAdmin: synced.isAdmin,
  };
}

export type AdminActionGuardResult =
  | { ok: true; userId: string; email: string }
  | { ok: false; status: 403; error: string };

/**
 * Server Action guard for admin mutations.
 * Returns a 403 Forbidden result object instead of redirecting when unauthorized.
 */
export async function requireAdminAction(): Promise<AdminActionGuardResult> {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return {
      ok: false,
      status: 403,
      error: "403 Forbidden: Admin access is required.",
    };
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, isAdmin: true, isSuspended: true },
  });

  if (!dbUser || dbUser.isSuspended) {
    return {
      ok: false,
      status: 403,
      error: "403 Forbidden: Admin access is required.",
    };
  }

  const resolvedEmail = dbUser.email ?? session?.user?.email ?? null;
  const synced = await syncUserAdminAccess({
    id: dbUser.id,
    email: resolvedEmail,
    role: dbUser.role,
    isAdmin: dbUser.isAdmin,
  });

  if (!isAdminUser({ email: resolvedEmail, role: synced.role, isAdmin: synced.isAdmin })) {
    return {
      ok: false,
      status: 403,
      error: "403 Forbidden: Admin access is required.",
    };
  }

  return {
    ok: true,
    userId: dbUser.id,
    email: dbUser.email,
  };
}
