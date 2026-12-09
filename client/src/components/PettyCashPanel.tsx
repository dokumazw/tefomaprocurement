import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Banknote, FileText, Loader2, Receipt, Undo2 } from 'lucide-react';
import {
  CURRENCIES,
  PETTY_CASH_MARKABLE_STATUSES,
  PETTY_CASH_STATE_LABELS,
  TEXT_LIMITS,
  formatCurrency,
  isProcurementHead,
  todayKey,
  validatePettyCashMark,
  validatePettyCashReceipt,
  validatePettyCashUnmark
} from '@fossil/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import Modal, { ModalFooter } from './Modal';
import FieldError from './FieldError';
import { useFormValidation } from '../lib/useFormValidation';
import { openPettyCashReceipt, pettyCashAPI } from '../services/pettyCash.service';

type Dialog = 'mark' | 'unmark' | 'record' | null;

const EMPTY_RECEIPT = {
  vendorName: '',
  amount: '',
  currency: '',
  receiptNumber: '',
  purchasedAt: '',
  purchasedByName: '',
  notes: '',
  receipt: null as null | { fileName: string; fileData: string; mimeType: string }
};

const input =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary';
const label = 'block text-sm font-medium text-gray-700 mb-1';

const shortDate = (value?: string) => (value ? new Date(value).toLocaleDateString('en-ZA') : '—');

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Petty cash on the requisition page.
 *
 * For procurement, on a requisition that has reached them and has nothing
 * sourced yet, an offer to buy it from petty cash instead. On one being bought
 * from petty cash, where it stands: the reason, then the purchase once it is
 * recorded, with its receipt. Procurement records the purchase or returns the
 * requisition to the procurement route from here; everyone else reads.
 *
 * `onChanged` reloads the requisition after this panel changes it.
 */
export default function PettyCashPanel({ requisition, onChanged }: { requisition: any; onChanged?: () => void }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isProcurement = user?.role === 'procurement_officer' || isProcurementHead(user);

  const onPettyCash = requisition?.purchaseRoute === 'petty_cash';
  // Marking one awaiting acceptance accepts it: not for an officer stores sent it past.
  const userId = String(user?._id || user?.id || '');
  const assignedElsewhere =
    user?.role === 'procurement_officer' &&
    requisition?.status === 'pending_acceptance' &&
    !!requisition?.assignedOfficer &&
    String(requisition.assignedOfficer._id || requisition.assignedOfficer) !== userId;
  // Nothing sourced yet: no RFQ and no purchase order.
  const markable =
    isProcurement &&
    !assignedElsewhere &&
    !onPettyCash &&
    PETTY_CASH_MARKABLE_STATUSES.includes(requisition?.status) &&
    !requisition?.rfq &&
    !requisition?.purchaseOrder;
  const shown = onPettyCash || markable;

  const [details, setDetails] = useState<any>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState({ ...EMPTY_RECEIPT });

  const markForm = useFormValidation(validatePettyCashMark, { reason });
  const unmarkForm = useFormValidation(validatePettyCashUnmark, { reason: note });
  const receiptForm = useFormValidation(validatePettyCashReceipt, receipt);

  const requisitionId = requisition?._id;
  const recordedAt = requisition?.pettyCash?.recordedAt;
  useEffect(() => {
    if (!shown || !requisitionId) {
      setDetails(null);
      return;
    }
    let cancelled = false;
    pettyCashAPI
      .getDetails(requisitionId)
      .then((res) => {
        if (!cancelled) setDetails(res.data?.data || null);
      })
      .catch(() => {
        if (!cancelled) setDetails(null);
      });
    return () => {
      cancelled = true;
    };
  }, [shown, requisitionId, requisition?.purchaseRoute, recordedAt]);

  if (!shown) return null;

  const pc = details?.pettyCash;
  const state: string = pc?.state || (recordedAt ? 'recorded' : 'awaiting_receipt');
  const baseCurrency = details?.baseCurrency || requisition?.currency || 'USD';
  const limitUsd: number | null = details?.limitUsd ?? null;
  const overLimit = details ? details.withinLimit === false : false;

  const close = () => {
    if (saving) return;
    setDialog(null);
  };

  const openMark = () => {
    setReason('');
    markForm.reset();
    setDialog('mark');
  };
  const openUnmark = () => {
    setNote('');
    unmarkForm.reset();
    setDialog('unmark');
  };
  const openRecord = () => {
    setReceipt({ ...EMPTY_RECEIPT, currency: baseCurrency, purchasedAt: todayKey() });
    receiptForm.reset();
    setDialog('record');
  };

  const run = async (form: { fromServer: (e: any) => boolean }, action: () => Promise<any>, fallback: string) => {
    try {
      setSaving(true);
      const res = await action();
      showToast(res.data?.message || 'Saved', 'success');
      setDialog(null);
      onChanged?.();
    } catch (error: any) {
      if (!form.fromServer(error)) showToast(error.response?.data?.message || fallback, 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitMark = () => {
    if (!markForm.check()) return;
    run(markForm, () => pettyCashAPI.mark(requisitionId, { reason }), 'Could not send it to petty cash');
  };
  const submitUnmark = () => {
    if (!unmarkForm.check()) return;
    run(unmarkForm, () => pettyCashAPI.unmark(requisitionId, { reason: note }), 'Could not return it to procurement');
  };
  const submitReceipt = () => {
    if (!receiptForm.check()) return;
    run(
      receiptForm,
      () => pettyCashAPI.recordReceipt(requisitionId, { ...receipt, receipt: receipt.receipt || undefined }),
      'Could not record the purchase'
    );
  };

  const chooseFile = async (file?: File | null) => {
    if (!file) {
      setReceipt((r) => ({ ...r, receipt: null }));
      return;
    }
    try {
      const fileData = await readAsDataUrl(file);
      setReceipt((r) => ({ ...r, receipt: { fileName: file.name, fileData, mimeType: file.type } }));
    } catch {
      showToast('Could not read that file', 'error');
    }
  };

  const openReceipt = async () => {
    try {
      setOpening(true);
      await openPettyCashReceipt(requisitionId);
    } catch (error: any) {
      showToast(error.message || 'Could not open the receipt', 'error');
    } finally {
      setOpening(false);
    }
  };

  const limitLine =
    limitUsd === null
      ? 'This unit sets no petty cash limit.'
      : `This unit's petty cash limit is ${formatCurrency(limitUsd, 'USD')} a purchase.`;

  return (
    <section className="bg-white rounded-2xl shadow-sm border border-amber-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="flex items-center gap-2 font-semibold text-gray-900">
          <Banknote className="h-4 w-4 text-amber-600" />
          Petty cash
        </h2>
        {onPettyCash && (
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${
              state === 'recorded' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
            }`}
          >
            {PETTY_CASH_STATE_LABELS[state as keyof typeof PETTY_CASH_STATE_LABELS] || state}
          </span>
        )}
      </div>

      {/* Offer: buy it from petty cash instead of sourcing it. */}
      {markable && (
        <>
          <p className="text-sm text-gray-600">
            Small or urgent purchases can be bought from petty cash instead of through an RFQ and purchase
            order. The requisition {requisition.status === 'pending_acceptance' ? 'is accepted and ' : ''}
            goes on the petty cash register, and is complete once the receipt is recorded.
          </p>
          <p className={`mt-2 text-xs ${overLimit ? 'text-red-700' : 'text-gray-500'}`}>
            {limitLine}
            {overLimit && details?.estimateUsd !== undefined &&
              ` The estimate, ${formatCurrency(details.estimateUsd, 'USD')}, is above it, so this requisition goes through procurement.`}
          </p>
          {!overLimit && (
            <button
              type="button"
              onClick={openMark}
              className="mt-3 inline-flex items-center gap-2 px-3 py-2 text-sm border border-amber-300 text-amber-800 rounded-lg hover:bg-amber-50 transition-colors"
            >
              <Banknote className="h-4 w-4" />
              Buy from petty cash
            </button>
          )}
        </>
      )}

      {/* Being bought from petty cash. */}
      {onPettyCash && (
        <>
          <p className="text-sm text-gray-600">
            Bought from petty cash, not through an RFQ or purchase order.
            {pc?.reason && (
              <>
                {' '}
                <span className="font-medium text-gray-800">Reason:</span> {pc.reason}
              </>
            )}
          </p>
          {(pc?.markedBy || pc?.markedAt) && (
            <p className="mt-1 text-xs text-gray-500">
              Sent to petty cash{pc?.markedBy ? ` by ${pc.markedBy}` : ''}
              {pc?.markedAt ? ` on ${shortDate(pc.markedAt)}` : ''}
            </p>
          )}

          {state === 'recorded' && pc && (
            <dl className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 border-t border-gray-100 pt-4">
              {[
                { term: 'Bought from', value: pc.vendorName },
                { term: 'Amount paid', value: formatCurrency(Number(pc.amount || 0), pc.currency || baseCurrency) },
                { term: 'Receipt no.', value: pc.receiptNumber },
                { term: 'Date bought', value: shortDate(pc.purchasedAt) },
                { term: 'Bought by', value: pc.purchasedByName },
                {
                  term: 'Recorded',
                  value: `${shortDate(pc.recordedAt)}${pc.recordedBy ? ` by ${pc.recordedBy}` : ''}`
                }
              ].map((row) => (
                <div key={row.term} className="min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-gray-400">{row.term}</dt>
                  <dd className="mt-0.5 text-sm font-medium text-gray-900 truncate" title={String(row.value || '')}>
                    {row.value || '—'}
                  </dd>
                </div>
              ))}
              {pc.notes && (
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-[11px] uppercase tracking-wide text-gray-400">Notes</dt>
                  <dd className="mt-0.5 text-sm text-gray-700">{pc.notes}</dd>
                </div>
              )}
            </dl>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {state === 'recorded' && pc?.hasReceipt && (
              <button
                type="button"
                onClick={openReceipt}
                disabled={opening}
                className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                Open receipt
              </button>
            )}
            {isProcurement && state === 'awaiting_receipt' && requisition.status === 'accepted' && (
              <>
                <button
                  type="button"
                  onClick={openRecord}
                  className="inline-flex items-center gap-2 px-3 py-2 text-sm bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                >
                  <Receipt className="h-4 w-4" />
                  Record purchase
                </button>
                <button
                  type="button"
                  onClick={openUnmark}
                  className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  <Undo2 className="h-4 w-4" />
                  Return to procurement
                </button>
              </>
            )}
            {isProcurement && (
              <Link to="/app/petty-cash" className="text-sm font-medium text-primary hover:underline">
                Petty cash register →
              </Link>
            )}
          </div>
        </>
      )}

      {/* Send to petty cash */}
      <Modal isOpen={dialog === 'mark'} onClose={close} title="Buy from petty cash">
        <div ref={markForm.formRef} className="space-y-4">
          <p className="text-sm text-gray-600">
            No RFQ or purchase order will be raised. The requester and finance are told. {limitLine}
          </p>
          <div>
            <label htmlFor="petty-cash-reason" className={label}>
              Why petty cash? <span className="text-red-600">(required)</span>
            </label>
            <textarea
              id="petty-cash-reason"
              rows={3}
              maxLength={TEXT_LIMITS.long}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Small value, needed on site today"
              className={input}
              {...markForm.invalid('reason')}
            />
            <FieldError message={markForm.errors.reason} />
          </div>
          <ModalFooter>
            <button type="button" onClick={close} className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-medium hover:bg-gray-50">
              Cancel
            </button>
            <button
              type="button"
              onClick={submitMark}
              disabled={saving}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary-dark disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send to petty cash'}
            </button>
          </ModalFooter>
        </div>
      </Modal>

      {/* Return to procurement */}
      <Modal isOpen={dialog === 'unmark'} onClose={close} title="Return to procurement">
        <div ref={unmarkForm.formRef} className="space-y-4">
          <p className="text-sm text-gray-600">
            The requisition stays accepted and can be sourced through an RFQ. The requester and finance are told.
          </p>
          <div>
            <label htmlFor="petty-cash-unmark-note" className={label}>
              Note (optional)
            </label>
            <textarea
              id="petty-cash-unmark-note"
              rows={2}
              maxLength={TEXT_LIMITS.long}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={input}
              {...unmarkForm.invalid('reason')}
            />
            <FieldError message={unmarkForm.errors.reason} />
          </div>
          <ModalFooter>
            <button type="button" onClick={close} className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-medium hover:bg-gray-50">
              Cancel
            </button>
            <button
              type="button"
              onClick={submitUnmark}
              disabled={saving}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary-dark disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Return to procurement'}
            </button>
          </ModalFooter>
        </div>
      </Modal>

      {/* Record the purchase */}
      <Modal
        isOpen={dialog === 'record'}
        onClose={close}
        title="Record petty cash purchase"
        subtitle={requisition.requisitionNumber}
        size="lg"
      >
        <div ref={receiptForm.formRef} className="space-y-4">
          <p className="text-sm text-gray-600">
            Recording the purchase completes the requisition. Nothing is received into stores. {limitLine}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="pc-vendor" className={label}>Bought from</label>
              <input
                id="pc-vendor"
                maxLength={TEXT_LIMITS.name}
                value={receipt.vendorName}
                onChange={(e) => setReceipt((r) => ({ ...r, vendorName: e.target.value }))}
                className={input}
                {...receiptForm.invalid('vendorName')}
              />
              <FieldError message={receiptForm.errors.vendorName} />
            </div>
            <div>
              <label htmlFor="pc-amount" className={label}>Amount paid</label>
              <input
                id="pc-amount"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={receipt.amount}
                onChange={(e) => setReceipt((r) => ({ ...r, amount: e.target.value }))}
                className={input}
                {...receiptForm.invalid('amount')}
              />
              <FieldError message={receiptForm.errors.amount} />
            </div>
            <div>
              <label htmlFor="pc-currency" className={label}>Currency</label>
              <select
                id="pc-currency"
                value={receipt.currency}
                onChange={(e) => setReceipt((r) => ({ ...r, currency: e.target.value }))}
                className={input}
                {...receiptForm.invalid('currency')}
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
              <FieldError message={receiptForm.errors.currency} />
            </div>
            <div>
              <label htmlFor="pc-receipt-number" className={label}>Receipt number</label>
              <input
                id="pc-receipt-number"
                maxLength={TEXT_LIMITS.name}
                value={receipt.receiptNumber}
                onChange={(e) => setReceipt((r) => ({ ...r, receiptNumber: e.target.value }))}
                className={input}
                {...receiptForm.invalid('receiptNumber')}
              />
              <FieldError message={receiptForm.errors.receiptNumber} />
            </div>
            <div>
              <label htmlFor="pc-date" className={label}>Date bought</label>
              <input
                id="pc-date"
                type="date"
                max={todayKey()}
                value={receipt.purchasedAt}
                onChange={(e) => setReceipt((r) => ({ ...r, purchasedAt: e.target.value }))}
                className={input}
                {...receiptForm.invalid('purchasedAt')}
              />
              <FieldError message={receiptForm.errors.purchasedAt} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="pc-buyer" className={label}>Bought by</label>
              <input
                id="pc-buyer"
                maxLength={TEXT_LIMITS.name}
                value={receipt.purchasedByName}
                onChange={(e) => setReceipt((r) => ({ ...r, purchasedByName: e.target.value }))}
                placeholder="Who went to buy it"
                className={input}
                {...receiptForm.invalid('purchasedByName')}
              />
              <FieldError message={receiptForm.errors.purchasedByName} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="pc-file" className={label}>Receipt photo or PDF (optional)</label>
              <input
                id="pc-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                onChange={(e) => chooseFile(e.target.files?.[0])}
                className="block w-full text-sm text-gray-600 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-gray-100 file:text-gray-700"
                {...receiptForm.invalid('receipt')}
              />
              <p className="mt-1 text-xs text-gray-400">JPEG, PNG, WebP, HEIC or PDF, up to 5MB.</p>
              <FieldError message={receiptForm.errors.receipt} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="pc-notes" className={label}>Notes (optional)</label>
              <textarea
                id="pc-notes"
                rows={2}
                maxLength={TEXT_LIMITS.long}
                value={receipt.notes}
                onChange={(e) => setReceipt((r) => ({ ...r, notes: e.target.value }))}
                className={input}
                {...receiptForm.invalid('notes')}
              />
              <FieldError message={receiptForm.errors.notes} />
            </div>
          </div>
          <ModalFooter>
            <button type="button" onClick={close} className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-medium hover:bg-gray-50">
              Cancel
            </button>
            <button
              type="button"
              onClick={submitReceipt}
              disabled={saving}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary-dark disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Record purchase'}
            </button>
          </ModalFooter>
        </div>
      </Modal>
    </section>
  );
}
