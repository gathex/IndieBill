import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/theme-toggle";
import { DatabaseUnavailableRetryButton } from "@/components/database-unavailable-retry-button";

export function DatabaseUnavailableCard() {
  return (
    <div className="mx-auto my-12 w-full max-w-md rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-zinc-900 p-7 shadow-lg text-center">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
        Database Temporarily Unavailable
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
        We could not reach the database right now. Your session is still intact—please try again in a moment.
      </p>
      <DatabaseUnavailableRetryButton />
    </div>
  );
}

export function DatabaseUnavailableScreen() {
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 flex flex-col">
      <header className="w-full border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <BrandLogo size={30} />
          <ThemeToggle />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <DatabaseUnavailableCard />
      </main>
    </div>
  );
}
