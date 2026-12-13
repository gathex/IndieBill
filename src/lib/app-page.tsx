import type { ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { formatDbError, isDbUnavailableError } from "@/lib/db";
import { DatabaseUnavailableCard } from "@/components/database-unavailable";

/**
 * Runs an authenticated app page render and returns a graceful fallback UI if the
 * database cannot be reached, avoiding uncaught server errors inside `<Suspense>`.
 */
export async function withAppDbFallback(
  context: string,
  render: () => Promise<ReactNode>,
): Promise<ReactNode> {
  try {
    return await render();
  } catch (error) {
    unstable_rethrow(error);
    if (isDbUnavailableError(error)) {
      console.error(`[${context}] Database unavailable:`, formatDbError(error));
      return <DatabaseUnavailableCard />;
    }
    throw error;
  }
}
