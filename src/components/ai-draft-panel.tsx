"use client";

import { useState, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type AiDraft = {
  error?: string;
  matchedClientId?: string | null;
  clientName?: string | null;
  currency?: string;
  issueDate?: string;
  dueDate?: string;
  items?: Array<{
    description: string;
    quantity: number;
    rate: number | null;
    taxRate: number;
    unit: string | null;
  }>;
  discountPercent?: number;
  notes?: string | null;
};

export function AiDraftPanel({ kind, onDraft, children }: {
  kind: "invoice" | "quotation";
  onDraft: (draft: AiDraft) => string | void;
  children?: ReactNode;
}) {
  const aiInputRef = useRef<HTMLInputElement>(null);
  const examples = kind === "invoice" ? [
    "Bill Ravi ₹15,000 for 3 packaging mockups + 18% GST, due in 7 days",
    "Arjun ku 12k logo & branding + 18% GST, Net 15",
  ] : ["Quote Ravi ₹15,000 for 3 mockups, valid for 30 days"];
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  async function handleAiGenerate() {
    const prompt = aiPrompt.trim();
    if (!prompt) {
      setAiError("Enter a short description first.");
      return;
    }

    setAiLoading(true);
    setAiError(null);
    setAiMessage(null);

    try {
      const localToday = new Date().toLocaleDateString("en-CA");
      const res = await fetch("/api/ai/prompt-to-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          kind,
          today: /^\d{4}-\d{2}-\d{2}$/.test(localToday) ? localToday : undefined,
        }),
      });

      const payload = (await res.json()) as AiDraft;

      if (!res.ok) {
        setAiError(payload.error || "Failed to generate draft.");
        return;
      }

      const message = onDraft(payload);
      setAiMessage(message || "Review the draft below before saving.");
    } catch {
      setAiError("Network error while contacting AI service. Please try again.");
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 sm:p-5 text-zinc-100 shadow-lg ring-1 ring-emerald-500/15">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/15 text-[#10B981]">
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z" />
            </svg>
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-white">
                AI draft
              </span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[#10B981]">
                Gemini
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Describe your {kind} in English or Tanglish to auto-fill a draft.
            </p>
          </div>
        </div>
        {children}
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <Input
          ref={aiInputRef}
          type="text"
          value={aiPrompt}
          onChange={(e) => {
            setAiPrompt(e.target.value);
            if (aiError) setAiError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void handleAiGenerate();
            }
          }}
          maxLength={1500}
          placeholder={examples[0]}
          aria-label={`Describe your ${kind} for an AI draft`}
          disabled={aiLoading}
          className="flex-1 h-10 border-zinc-800 bg-zinc-900 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-[#10B981]"
        />
        <Button
          type="button"
          onClick={() => void handleAiGenerate()}
          disabled={aiLoading || !aiPrompt.trim()}
          className="h-10 shrink-0 bg-[#10B981] text-zinc-950 hover:bg-emerald-400 font-semibold px-4 cursor-pointer disabled:opacity-50"
        >
          {aiLoading ? (
            <span className="inline-flex items-center gap-2">
              <svg
                className="h-4 w-4 animate-spin"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-85"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                />
              </svg>
              Generating…
            </span>
          ) : (
            "Generate Draft"
          )}
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-zinc-500">Try:</span>
        {examples.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => {
              setAiPrompt(example);
              setAiError(null);
              aiInputRef.current?.focus();
            }}
            disabled={aiLoading}
            className="rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 text-xs text-zinc-300 transition-colors hover:border-emerald-500/40 hover:bg-zinc-900 hover:text-emerald-300 text-left cursor-pointer"
          >
            {example}
          </button>
        ))}
      </div>

      {aiError ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300"
        >
          <svg
            className="h-4 w-4 shrink-0 mt-0.5 text-rose-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span className="break-words">{aiError}</span>
        </div>
      ) : aiMessage ? (
        <p role="status" className="mt-3 text-xs font-medium text-[#10B981]">
          {aiMessage}
        </p>
      ) : null}
    </div>
  );
}
