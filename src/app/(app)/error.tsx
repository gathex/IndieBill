"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function AppError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[AppError]", error);
  }, [error]);

  return (
    <div className="mx-auto my-12 w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-7 shadow-lg text-center">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
        Something went wrong
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
        We hit an unexpected error while loading this page. Please try again.
      </p>
      <div className="mt-5 flex flex-col sm:flex-row gap-2.5 justify-center">
        <Button type="button" onClick={() => retry()}>
          Try again
        </Button>
        <Link href="/dashboard">
          <Button type="button" variant="outline" className="w-full sm:w-auto">
            Go to Dashboard
          </Button>
        </Link>
      </div>
    </div>
  );
}
