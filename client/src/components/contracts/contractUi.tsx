import React from 'react';
import { CONTRACT_STATE_LABELS, CONTRACT_TYPE_LABELS, formatCurrency, type ContractState } from '@fossil/shared';

/** A contract as the API sends it: details, today's state, and no file body. */
export interface Contract {
  _id: string;
  title: string;
  reference?: string;
  type: string;
  startDate: string;
  endDate?: string;
  value?: number;
  currency?: string;
  paymentTerms?: string;
  noticeDays: number;
  /** Procurement's own; never sent to the supplier. */
  notes?: string;
  state: ContractState;
  daysLeft: number | null;
  hasDocument: boolean;
  document?: { name: string; mimeType?: string; size?: number; uploadedAt?: string; uploadedBy?: string };
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  termination?: { at: string; reason?: string; by?: string; recordedAt?: string };
  supplier?: { _id: string; companyName: string; tradingName?: string; supplierCode?: string; status?: string };
}

const STATE_STYLES: Record<ContractState, string> = {
  upcoming: 'bg-sky-50 text-sky-700 border-sky-200',
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  expiring: 'bg-amber-50 text-amber-800 border-amber-200',
  expired: 'bg-red-50 text-red-700 border-red-200',
  terminated: 'bg-gray-100 text-gray-600 border-gray-200'
};

export function ContractStateBadge({ state }: { state: ContractState }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${STATE_STYLES[state] || STATE_STYLES.active}`}>
      {CONTRACT_STATE_LABELS[state] || state}
    </span>
  );
}

export function contractTypeLabel(type: string): string {
  return (CONTRACT_TYPE_LABELS as Record<string, string>)[type] || type;
}

/** A contract date as a day in Zimbabwe, e.g. "16 Nov 2026"; the dates are days, not moments. */
export function formatDay(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Harare' });
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** What the dates mean today, in a few words: "Ends in 12 days", "Ended 3 days ago". */
export function contractTiming(contract: Pick<Contract, 'state' | 'daysLeft' | 'startDate' | 'termination'>): string {
  const { state, daysLeft } = contract;
  if (state === 'terminated') return contract.termination?.at ? `Terminated ${formatDay(contract.termination.at)}` : 'Terminated';
  if (state === 'upcoming') return `Starts ${formatDay(contract.startDate)}`;
  if (daysLeft === null) return 'No end date';
  if (daysLeft < 0) return `Ended ${plural(-daysLeft, 'day')} ago`;
  if (daysLeft === 0) return 'Ends today';
  if (daysLeft === 1) return 'Ends tomorrow';
  return `Ends in ${plural(daysLeft, 'day')}`;
}

export function contractPeriod(contract: Pick<Contract, 'startDate' | 'endDate'>): string {
  return `${formatDay(contract.startDate)} – ${contract.endDate ? formatDay(contract.endDate) : 'no end date'}`;
}

export function contractValue(contract: Pick<Contract, 'value' | 'currency'>): string {
  return typeof contract.value === 'number' ? formatCurrency(contract.value, contract.currency) : '';
}

export function fileSizeText(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/** The message in a failed blob request, which arrives as a Blob rather than JSON. */
export async function blobErrorMessage(error: any, fallback: string): Promise<string> {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.message) return parsed.message;
    } catch {
      // Not JSON: fall through to the fallback.
    }
  }
  return data?.message || fallback;
}

/**
 * Opens a contract's signed document in a new tab. The tab is opened before
 * the file is fetched, so the browser does not treat it as an unasked popup.
 */
export async function openContractDocument(fetchFile: () => Promise<{ data: Blob }>, onError: (message: string) => void) {
  const tab = window.open('', '_blank');
  try {
    const response = await fetchFile();
    const url = URL.createObjectURL(response.data);
    if (tab) {
      tab.location.href = url;
    } else {
      window.location.assign(url);
    }
    // The tab has its own copy once loaded.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab?.close();
    onError(await blobErrorMessage(error, 'Could not open the document'));
  }
}

/** Saves a contract's signed document under its own name. */
export async function downloadContractDocument(
  fetchFile: () => Promise<{ data: Blob }>,
  fileName: string,
  onError: (message: string) => void
) {
  try {
    const response = await fetchFile();
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'contract';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch (error) {
    onError(await blobErrorMessage(error, 'Could not download the document'));
  }
}

/** A labelled fact in a contract card. */
export function ContractFact({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="text-sm text-gray-900 break-words">{children}</dd>
    </div>
  );
}
