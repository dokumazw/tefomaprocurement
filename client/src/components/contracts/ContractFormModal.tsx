import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import {
  CONTRACT_DEFAULT_NOTICE_DAYS,
  CONTRACT_DOCUMENT_EXTENSIONS,
  CONTRACT_TYPES,
  CURRENCIES,
  DEFAULT_CURRENCY,
  dateKey,
  todayKey,
  validateContract,
  validateContractTermination
} from '@fossil/shared';
import { Modal } from '../Modal';
import FieldError from '../FieldError';
import { useFormValidation } from '../../lib/useFormValidation';
import { contractTypeLabel, fileSizeText, readFileAsDataUrl, type Contract } from './contractUi';

export const inputClass =
  'w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none';
const labelClass = 'block text-sm font-medium text-gray-700 mb-1.5';
const ACCEPT = CONTRACT_DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',');

interface FormValues {
  title: string;
  reference: string;
  type: string;
  startDate: string;
  endDate: string;
  value: string;
  currency: string;
  paymentTerms: string;
  noticeDays: string;
  notes: string;
}

function initialValues(contract?: Contract | null): FormValues {
  if (!contract) {
    return {
      title: '',
      reference: '',
      type: '',
      startDate: todayKey(),
      endDate: '',
      value: '',
      currency: DEFAULT_CURRENCY,
      paymentTerms: '',
      noticeDays: String(CONTRACT_DEFAULT_NOTICE_DAYS),
      notes: ''
    };
  }
  return {
    title: contract.title || '',
    reference: contract.reference || '',
    type: contract.type || '',
    startDate: dateKey(contract.startDate) || '',
    endDate: dateKey(contract.endDate) || '',
    value: typeof contract.value === 'number' ? String(contract.value) : '',
    currency: contract.currency || DEFAULT_CURRENCY,
    paymentTerms: contract.paymentTerms || '',
    noticeDays: String(contract.noticeDays ?? CONTRACT_DEFAULT_NOTICE_DAYS),
    notes: contract.notes || ''
  };
}

/**
 * Add a contract, or edit one. A new contract can carry its signed document;
 * an existing one has its document replaced from the contract card instead.
 */
export function ContractFormModal({
  isOpen,
  contract,
  supplierName,
  onClose,
  onSave
}: {
  isOpen: boolean;
  /** The contract being edited; none to add one. */
  contract?: Contract | null;
  supplierName?: string;
  onClose: () => void;
  /** Resolves when saved; throws the API error otherwise. */
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const editing = !!contract;
  const [values, setValues] = useState<FormValues>(() => initialValues(contract));
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);
  const form = useFormValidation(validateContract, {
    ...values,
    // The size of the chosen file is checked before it is read.
    ...(file ? { fileName: file.name, fileSize: file.size } : {})
  });

  useEffect(() => {
    if (!isOpen) return;
    setValues(initialValues(contract));
    setFile(null);
    setError('');
    form.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contract?._id]);

  const set = (field: keyof FormValues) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  const save = async () => {
    setError('');
    if (!form.check()) return;
    try {
      setSaving(true);
      const body: Record<string, unknown> = { ...values };
      if (!values.value.trim()) body.currency = '';
      if (file) {
        body.fileName = file.name;
        body.fileData = await readFileAsDataUrl(file);
        body.mimeType = file.type || undefined;
      }
      await onSave(body);
    } catch (err: any) {
      if (!form.fromServer(err)) setError(err?.response?.data?.message || err?.message || 'Could not save the contract');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (!saving) onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      size="lg"
      title={editing ? 'Edit contract' : 'Add contract'}
      subtitle={supplierName}
      footer={
        <>
          <button type="button" onClick={close} disabled={saving} className="px-4 py-2.5 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            Cancel
          </button>
          <button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-sm font-medium text-white hover:bg-primary-dark disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {editing ? 'Save changes' : 'Add contract'}
          </button>
        </>
      }
    >
      <div ref={form.formRef} className="space-y-4">
        {error && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="contract-title">Title</label>
            <input id="contract-title" className={inputClass} value={values.title} onChange={set('title')} maxLength={200} placeholder="e.g. Diesel supply 2027" {...form.invalid('title')} />
            <FieldError message={form.errors.title} />
          </div>
          <div>
            <label className={labelClass} htmlFor="contract-reference">Reference number <span className="text-gray-400 font-normal">(optional)</span></label>
            <input id="contract-reference" className={inputClass} value={values.reference} onChange={set('reference')} maxLength={60} {...form.invalid('reference')} />
            <FieldError message={form.errors.reference} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={labelClass} htmlFor="contract-type">Type</label>
            <select id="contract-type" className={inputClass} value={values.type} onChange={set('type')} {...form.invalid('type')}>
              <option value="">Choose…</option>
              {CONTRACT_TYPES.map((type) => (
                <option key={type} value={type}>{contractTypeLabel(type)}</option>
              ))}
            </select>
            <FieldError message={form.errors.type} />
          </div>
          <div>
            <label className={labelClass} htmlFor="contract-start">Start date</label>
            <input id="contract-start" type="date" className={inputClass} value={values.startDate} onChange={set('startDate')} {...form.invalid('startDate')} />
            <FieldError message={form.errors.startDate} />
          </div>
          <div>
            <label className={labelClass} htmlFor="contract-end">End date <span className="text-gray-400 font-normal">(optional)</span></label>
            <input id="contract-end" type="date" className={inputClass} value={values.endDate} onChange={set('endDate')} min={values.startDate || undefined} {...form.invalid('endDate')} />
            <FieldError message={form.errors.endDate} />
            {!values.endDate && !form.errors.endDate && <p className="mt-1 text-xs text-gray-500">Leave empty if it runs until terminated.</p>}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={labelClass} htmlFor="contract-value">Value <span className="text-gray-400 font-normal">(optional)</span></label>
            <input id="contract-value" inputMode="decimal" className={inputClass} value={values.value} onChange={set('value')} placeholder="0.00" {...form.invalid('value')} />
            <FieldError message={form.errors.value} />
          </div>
          <div>
            <label className={labelClass} htmlFor="contract-currency">Currency</label>
            <select id="contract-currency" className={inputClass} value={values.currency} onChange={set('currency')} {...form.invalid('currency')}>
              {CURRENCIES.map((currency) => (
                <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>
              ))}
            </select>
            <FieldError message={form.errors.currency} />
          </div>
          <div>
            <label className={labelClass} htmlFor="contract-notice">Warn this many days before the end</label>
            <input id="contract-notice" type="number" min={0} max={365} step={1} className={inputClass} value={values.noticeDays} onChange={set('noticeDays')} {...form.invalid('noticeDays')} />
            <FieldError message={form.errors.noticeDays} />
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="contract-terms">Payment terms <span className="text-gray-400 font-normal">(optional)</span></label>
          <textarea id="contract-terms" rows={2} className={inputClass} value={values.paymentTerms} onChange={set('paymentTerms')} maxLength={2000} placeholder="e.g. 30 days from statement" {...form.invalid('paymentTerms')} />
          <FieldError message={form.errors.paymentTerms} />
        </div>

        <div>
          <label className={labelClass} htmlFor="contract-notes">Internal notes <span className="text-gray-400 font-normal">(optional, not shown to the supplier)</span></label>
          <textarea id="contract-notes" rows={3} className={inputClass} value={values.notes} onChange={set('notes')} maxLength={2000} {...form.invalid('notes')} />
          <FieldError message={form.errors.notes} />
        </div>

        {!editing && (
          <div>
            <span className={labelClass}>Signed document <span className="text-gray-400 font-normal">(optional, up to 5 MB)</span></span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-700 hover:bg-gray-50"
                {...form.invalid('fileData')}
              >
                <Paperclip className="h-4 w-4" />
                {file ? 'Choose another file' : 'Choose file'}
              </button>
              {file && (
                <span className="text-sm text-gray-700">
                  {file.name} <span className="text-gray-400">· {fileSizeText(file.size)}</span>
                  <button type="button" className="ml-2 text-xs text-gray-500 underline" onClick={() => setFile(null)}>Remove</button>
                </span>
              )}
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                  setFile(event.target.files?.[0] || null);
                  event.target.value = '';
                }}
              />
            </div>
            <FieldError message={form.errors.fileData || form.errors.fileName} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Terminate a contract: the day it ended and why. */
export function TerminateContractModal({
  isOpen,
  contract,
  onClose,
  onTerminate
}: {
  isOpen: boolean;
  contract?: Contract | null;
  onClose: () => void;
  onTerminate: (body: { date: string; reason: string }) => Promise<void>;
}) {
  const [values, setValues] = useState({ date: todayKey(), reason: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const form = useFormValidation((current: typeof values) => validateContractTermination(current), values);

  useEffect(() => {
    if (!isOpen) return;
    setValues({ date: todayKey(), reason: '' });
    setError('');
    form.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contract?._id]);

  const submit = async () => {
    setError('');
    if (!form.check()) return;
    try {
      setSaving(true);
      await onTerminate({ date: values.date, reason: values.reason.trim() });
    } catch (err: any) {
      if (!form.fromServer(err)) setError(err?.response?.data?.message || 'Could not terminate the contract');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (!saving) onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Terminate contract"
      subtitle={contract?.title}
      footer={
        <>
          <button type="button" onClick={close} disabled={saving} className="px-4 py-2.5 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            Cancel
          </button>
          <button type="button" onClick={submit} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Terminate contract
          </button>
        </>
      }
    >
      <div ref={form.formRef} className="space-y-4">
        <p className="text-sm text-gray-600">
          A terminated contract stays on record but can no longer be edited, and no more expiry warnings are sent for it.
          It does not stop the supplier being used.
        </p>
        {error && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        <div>
          <label className={labelClass} htmlFor="terminate-date">Terminated on</label>
          <input
            id="terminate-date"
            type="date"
            className={inputClass}
            value={values.date}
            max={todayKey()}
            onChange={(event) => setValues((current) => ({ ...current, date: event.target.value }))}
            {...form.invalid('date')}
          />
          <FieldError message={form.errors.date} />
        </div>
        <div>
          <label className={labelClass} htmlFor="terminate-reason">Reason</label>
          <textarea
            id="terminate-reason"
            rows={3}
            className={inputClass}
            value={values.reason}
            maxLength={2000}
            onChange={(event) => setValues((current) => ({ ...current, reason: event.target.value }))}
            {...form.invalid('reason')}
          />
          <FieldError message={form.errors.reason} />
        </div>
      </div>
    </Modal>
  );
}
