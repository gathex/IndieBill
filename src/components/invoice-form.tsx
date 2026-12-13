"use client";

import { useState } from "react";
import { AiDraftPanel, type AiDraft } from "@/components/ai-draft-panel";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createInvoice, updateInvoice } from "@/actions/invoices";
import { type InvoiceStatus } from "@/lib/invoices-shared";
import { computeGstTotals, getStateDisplayName } from "@/lib/gst";
import { formatCurrency } from "@/lib/utils";
import { CatalogPicker } from "@/components/catalog-picker";
import { type SerializedCatalogItem } from "@/components/catalog-manager";

export interface InvoiceFormInvoice {
  id: string;
  clientId: string;
  status: string;
  issueDate: string;
  dueDate: string;
  notes: string;
  discountPercent: number;
  taxRate: number;
  gstEnabled?: boolean;
  items: Array<{
    description: string;
    quantity: number;
    rate: number;
    amount: number;
    hsnSac?: string | null;
  }>;
}

interface InvoiceFormClientProps {
  clients: Array<{
    id: string;
    name: string;
    email: string;
    company: string | null;
    gstin?: string | null;
    state?: string | null;
  }>;
  invoice?: InvoiceFormInvoice | null;
  currency?: string;
  locale?: string;
  businessState?: string | null;
  businessGstin?: string | null;
  catalogItems?: SerializedCatalogItem[];
}

interface InvoiceItemRow {
  description: string;
  quantity: string;
  rate: string;
  unit?: string;
  hsnSac?: string;
}

const emptyItem = (): InvoiceItemRow => ({
  description: "",
  quantity: "1",
  rate: "",
  unit: "",
  hsnSac: "",
});

function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function InvoiceFormClient({
  clients,
  invoice,
  currency = "INR",
  locale,
  businessState,
  businessGstin,
  catalogItems,
}: InvoiceFormClientProps) {
  const router = useRouter();
  const isEdit = Boolean(invoice);
  const [itemsParentRef] = useAutoAnimate<HTMLDivElement>();

  const initialIssueDate = invoice?.issueDate
    ? invoice.issueDate.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const [activeCurrency, setActiveCurrency] = useState(currency);
  const [clientId, setClientId] = useState(invoice?.clientId ?? clients[0]?.id ?? "");
  const [missingClientName, setMissingClientName] = useState<string | null>(null);
  const [status, setStatus] = useState<InvoiceStatus>(() => {
    const initial = invoice?.status;
    return initial === "PARTIAL" || initial === "OVERDUE"
      ? "SENT"
      : ((initial as InvoiceStatus) ?? "DRAFT");
  });
  const [issueDate, setIssueDate] = useState(initialIssueDate);
  const [dueDate, setDueDate] = useState(
    invoice
      ? invoice.dueDate
        ? invoice.dueDate.slice(0, 10)
        : ""
      : addDaysToIsoDate(initialIssueDate, 14),
  );
  const [dueDateTouched, setDueDateTouched] = useState(Boolean(invoice));
  const [notes, setNotes] = useState(invoice?.notes ?? "");
  const [discountPercent, setDiscountPercent] = useState(String(invoice?.discountPercent ?? 0));
  const [taxRate, setTaxRate] = useState(String(invoice?.taxRate ?? 0));
  const [gstEnabled, setGstEnabled] = useState(
    invoice?.gstEnabled ?? Boolean(businessGstin || businessState),
  );
  const [items, setItems] = useState<InvoiceItemRow[]>(
    invoice?.items?.length
      ? invoice.items.map((i) => ({
          description: i.description,
          quantity: String(i.quantity),
          rate: String(i.rate),
          unit: "",
          hsnSac: i.hsnSac ?? "",
        }))
      : [emptyItem()],
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedClient = clients.find((c) => c.id === clientId);
  const clientState = selectedClient?.state;

  const subtotal = items.reduce(
    (sum, item) => sum + (parseFloat(item.quantity) || 0) * (parseFloat(item.rate) || 0),
    0,
  );
  const totals = computeGstTotals({
    subtotal,
    discountPercent: parseFloat(discountPercent) || 0,
    taxRate: parseFloat(taxRate) || 0,
    gstEnabled,
    businessState,
    clientState,
  });

  function updateItem(index: number, patch: Partial<InvoiceItemRow>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function applyCatalogItem(index: number, catalogItem: SerializedCatalogItem) {
    let desc = catalogItem.name;
    if (catalogItem.description) {
      desc += ` — ${catalogItem.description}`;
    }

    updateItem(index, {
      description: desc,
      rate: String(catalogItem.rate),
      unit: catalogItem.unit ?? "",
      hsnSac: catalogItem.hsnSac ?? "",
    });

    if (catalogItem.defaultTaxRate !== null && catalogItem.defaultTaxRate !== undefined) {
      setTaxRate(String(catalogItem.defaultTaxRate));
    }
  }

  function addFromCatalog(catalogItem: SerializedCatalogItem) {
    let desc = catalogItem.name;
    if (catalogItem.description) {
      desc += ` — ${catalogItem.description}`;
    }

    setItems((prev) => [
      ...prev,
      {
        description: desc,
        quantity: "1",
        rate: String(catalogItem.rate),
        unit: catalogItem.unit ?? "",
        hsnSac: catalogItem.hsnSac ?? "",
      },
    ]);

    if (catalogItem.defaultTaxRate !== null && catalogItem.defaultTaxRate !== undefined) {
      setTaxRate(String(catalogItem.defaultTaxRate));
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const cleanedItems = items
      .map((item) => ({
        description: item.description.trim(),
        quantity: parseFloat(item.quantity) || 1,
        rate: parseFloat(item.rate) || 0,
        hsnSac: item.hsnSac?.trim() || null,
      }))
      .filter((item) => item.description.length > 0);

    if (!clientId) {
      setError("Please select a client.");
      return;
    }
    if (cleanedItems.length === 0) {
      setError("Add at least one line item to the invoice.");
      return;
    }

    const statusValue =
      status === "PARTIAL" || status === "OVERDUE" ? "SENT" : status;
    if (statusValue === "SENT" && !dueDate.trim()) {
      setError("Please add a due date before marking this invoice as Sent.");
      return;
    }

    setSubmitting(true);
    try {
      const input = {
        clientId,
        status,
        issueDate: issueDate || new Date().toISOString(),
        dueDate: dueDate.trim() || null,
        notes: notes.trim() || null,
        discountPercent: parseFloat(discountPercent) || 0,
        taxRate: parseFloat(taxRate) || 0,
        gstEnabled,
        items: cleanedItems,
      };

      const result = invoice
        ? await updateInvoice(invoice.id, {
            ...input,
            status: statusValue,
          })
        : await createInvoice({
            ...input,
            status: statusValue,
          });

      router.push(`/invoices/${result.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save invoice.");
    } finally {
      setSubmitting(false);
    }
  }

  function applyDraft(payload: AiDraft) {
    setError(null);
    if (payload.matchedClientId && clients.some((c) => c.id === payload.matchedClientId)) {
      setClientId(payload.matchedClientId);
      setMissingClientName(null);
    } else if (payload.clientName) {
      setClientId("");
      setMissingClientName(payload.clientName);
    } else {
      setClientId("");
      setMissingClientName(null);
    }

    if (payload.currency) {
      setActiveCurrency(payload.currency);
    }
    if (payload.issueDate) {
      setIssueDate(payload.issueDate);
    }
    if (payload.dueDate) {
      setDueDate(payload.dueDate);
      setDueDateTouched(true);
    }
    if (Array.isArray(payload.items) && payload.items.length > 0) {
      setItems(
        payload.items.map((item) => ({
          description: item.description,
          quantity: String(item.quantity),
          rate: item.rate === null ? "" : String(item.rate),
          unit: item.unit ?? "",
          hsnSac: "",
        })),
      );
      const firstTax = payload.items.find((i) => i.taxRate > 0)?.taxRate ?? 0;
      setTaxRate(String(firstTax));
      if (firstTax > 0 && (businessState || businessGstin)) {
        setGstEnabled(true);
      }
    }
    setDiscountPercent(String(payload.discountPercent ?? 0));
    setNotes(payload.notes ?? "");
  }

  return (
    <div className="space-y-6">
      {!isEdit ? (
        <AiDraftPanel kind="invoice" onDraft={applyDraft}>
            {activeCurrency !== currency ? (
              <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300">
                <span>
                  Preview currency:{" "}
                  <strong className="text-[#10B981]">{activeCurrency}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveCurrency(currency)}
                  className="text-zinc-400 hover:text-zinc-100 underline underline-offset-2 cursor-pointer"
                >
                  Reset to {currency}
                </button>
              </div>
            ) : null}
        </AiDraftPanel>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="clientId">Client</Label>
            <select
              id="clientId"
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setMissingClientName(null);
              }}
              className="flex h-9 w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            >
              <option value="">{clients.length ? "Select a client" : "No clients yet"}</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.company ? `${client.company} — ${client.name}` : client.name}
                </option>
              ))}
            </select>
            {missingClientName ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Client &apos;{missingClientName}&apos; not found — select a client or{" "}
                <Link
                  href="/clients/new?next=/invoices/new"
                  className="font-medium underline underline-offset-2 hover:text-amber-500"
                >
                  create one
                </Link>
              </p>
            ) : null}
          </div>
        <div className="space-y-2">
          <Label htmlFor="status">Status</Label>
          <select
            id="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as InvoiceStatus)}
            className="flex h-9 w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <option value="DRAFT">Draft</option>
            <option value="SENT">Sent</option>
            <option value="PAID">Paid</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="issueDate">Issue date</Label>
          <Input
            id="issueDate"
            type="date"
            value={issueDate}
            onChange={(e) => {
              const nextIssue = e.target.value;
              setIssueDate(nextIssue);
              if (!isEdit && !dueDateTouched && nextIssue) {
                setDueDate(addDaysToIsoDate(nextIssue, 14));
              }
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="dueDate">
            Due date{status === "SENT" ? <span className="text-red-500"> *</span> : null}
          </Label>
          <Input
            id="dueDate"
            type="date"
            value={dueDate}
            onChange={(e) => {
              setDueDateTouched(true);
              setDueDate(e.target.value);
            }}
          />
          {!dueDate && status === "DRAFT" ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Optional for drafts, required before marking as Sent.
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="discountPercent">Discount %</Label>
          <Input
            id="discountPercent"
            type="number"
            min="0"
            step="0.01"
            value={discountPercent}
            onChange={(e) => setDiscountPercent(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="taxRate">Tax %</Label>
          <Input
            id="taxRate"
            type="number"
            min="0"
            step="0.01"
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value)}
          />
        </div>
      </div>

      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-3 bg-zinc-50/50 dark:bg-zinc-900/30">
        <div className="flex items-center justify-between">
          <div>
            <Label htmlFor="gstEnabled" className="text-sm font-medium cursor-pointer">
              Indian GST Invoice
            </Label>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Split tax into CGST + SGST (intra-state) or IGST (inter-state) based on place of supply.
            </p>
          </div>
          <input
            id="gstEnabled"
            type="checkbox"
            checked={gstEnabled}
            onChange={(e) => setGstEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-500 cursor-pointer"
          />
        </div>
        {gstEnabled ? (
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-4 text-xs text-zinc-600 dark:text-zinc-400">
            <div>
              <span className="font-semibold text-zinc-700 dark:text-zinc-300">Place of Supply:</span>{" "}
              {clientState ? getStateDisplayName(clientState) : "Not set on client (edit client to set state)"}
            </div>
            <div>
              <span className="font-semibold text-zinc-700 dark:text-zinc-300">Tax Type:</span>{" "}
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {totals.taxType === "INTRA_STATE"
                  ? "Intra-State (CGST + SGST)"
                  : totals.taxType === "INTER_STATE"
                  ? "Inter-State (IGST)"
                  : "None"}
              </span>
            </div>
            {selectedClient?.gstin ? (
              <div>
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Client GSTIN:</span>{" "}
                {selectedClient.gstin}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-base font-medium">Line items</Label>
          <CatalogPicker
            items={catalogItems}
            currency={activeCurrency}
            locale={locale}
            onSelect={addFromCatalog}
            buttonLabel="+ Add from catalog"
            size="sm"
          />
        </div>
        <div ref={itemsParentRef} className="space-y-3">
          {items.map((item, index) => (
            <div
              key={index}
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2.5 bg-zinc-50/50 dark:bg-zinc-900/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CatalogPicker
                    items={catalogItems}
                    currency={activeCurrency}
                    locale={locale}
                    onSelect={(cat) => applyCatalogItem(index, cat)}
                    buttonLabel="Select from catalog"
                    size="sm"
                  />
                  <div className="flex items-center gap-1.5">
                    <Input
                      placeholder="Unit (e.g. hr)"
                      value={item.unit ?? ""}
                      onChange={(e) => updateItem(index, { unit: e.target.value })}
                      className="h-7 w-24 text-xs"
                    />
                    <Input
                      placeholder="HSN/SAC"
                      value={item.hsnSac ?? ""}
                      onChange={(e) => updateItem(index, { hsnSac: e.target.value })}
                      className="h-7 w-28 text-xs font-mono"
                    />
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-zinc-500 hover:text-red-600 dark:hover:text-red-400"
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                  disabled={items.length === 1}
                >
                  ✕ Remove
                </Button>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-12 sm:col-span-6">
                  <Input
                    placeholder="Description"
                    value={item.description}
                    onChange={(e) => updateItem(index, { description: e.target.value })}
                    className="w-full"
                  />
                </div>
                <div className="col-span-6 sm:col-span-3">
                  <div className="relative">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Qty"
                      value={item.quantity}
                      onChange={(e) => updateItem(index, { quantity: e.target.value })}
                      className="w-full"
                    />
                    {item.unit ? (
                      <span className="absolute right-2.5 top-2 text-xs text-zinc-400 pointer-events-none font-mono">
                        {item.unit}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="col-span-6 sm:col-span-3">
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Rate"
                    required={Boolean(item.description.trim())}
                    value={item.rate}
                    onChange={(e) => updateItem(index, { rate: e.target.value })}
                    className="w-full"
                  />
                </div>
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setItems((prev) => [...prev, emptyItem()])}
          >
            + Add line item
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="notes">Notes</Label>
        <Textarea
          id="notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Payment instructions, thank you note…"
        />
      </div>

      <Card>
        <CardContent className="pt-6 space-y-1">
          <div className="flex justify-between text-sm">
            <span>Subtotal</span>
            <span>{formatCurrency(totals.subtotal, activeCurrency, locale)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Discount ({discountPercent || 0}%)</span>
            <span>-{formatCurrency(totals.discount, activeCurrency, locale)}</span>
          </div>
          {gstEnabled && totals.taxType === "INTRA_STATE" ? (
            <>
              <div className="flex justify-between text-sm">
                <span>CGST ({(totals.taxRate) / 2}%)</span>
                <span>{formatCurrency(totals.cgstAmount, activeCurrency, locale)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>SGST ({(totals.taxRate) / 2}%)</span>
                <span>{formatCurrency(totals.sgstAmount, activeCurrency, locale)}</span>
              </div>
            </>
          ) : gstEnabled && totals.taxType === "INTER_STATE" ? (
            <div className="flex justify-between text-sm">
              <span>IGST ({totals.taxRate}%)</span>
              <span>{formatCurrency(totals.igstAmount, activeCurrency, locale)}</span>
            </div>
          ) : (
            <div className="flex justify-between text-sm">
              <span>Tax ({parseFloat(taxRate) || 0}%)</span>
              <span>{formatCurrency(totals.tax, activeCurrency, locale)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-semibold pt-2 border-t">
            <span>Total ({activeCurrency})</span>
            <span>{formatCurrency(totals.total, activeCurrency, locale)}</span>
          </div>
        </CardContent>
      </Card>

      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving…" : isEdit ? "Update invoice" : "Create invoice"}
        </Button>
      </div>
    </form>
    </div>
  );
}
