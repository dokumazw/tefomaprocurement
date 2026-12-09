import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useToast } from './Toast';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';
import { sitesAPI } from '../services/sites.service';
import { Plus, Package, Save } from 'lucide-react';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import Modal, { ConfirmModal } from './Modal';
import RequisitionItemDrawer, { linePayload, withoutFileData, type RequisitionItem } from './RequisitionItemDrawer';
import { FormSteps, FormStepNav } from './FormSteps';
import FieldError from './FieldError';
import SpecMissingNote from './SpecMissingNote';
import { TEXT_LIMITS, hasErrors, validateRequisition, type FieldErrors } from '@fossil/shared';
import { serverFieldErrors, useFormValidation } from '../lib/useFormValidation';

const STEPS = [
  { label: 'Details', description: 'What the request is for' },
  { label: 'Items', description: 'From the stores catalogue, or new' },
  { label: 'Review & submit', description: 'Check, then send for approval' }
];

/** The step a field is on: the lines on Items, everything else on Details. */
const stepOf = (field: string) => (field === 'items' || field.startsWith('items.') ? 1 : 0);

/** The first step with a problem on it. */
const firstStepWithError = (errors: FieldErrors) => Math.min(...Object.keys(errors).map(stepOf));

/** What the API is sent, which is also what the shared validator checks. */
const toPayload = (data: any) => ({
  title: data.title,
  workOrder: data.workOrder,
  description: data.description,
  justification: data.description,
  urgency: data.urgency,
  // The site the request is raised for; left out, the API uses the requester's own.
  ...(data.forSiteId ? { forSiteId: data.forSiteId } : {}),
  items: (data.items || [])
    .filter((item: any) => item.description.trim())
    .map((item: any) => ({
      ...linePayload(item),
      estimatedUnitPrice: Number(item.estimatedUnitPrice) || 0
    }))
});

/** Whether a line is a catalogue item, with what stores holds, or a new one for stores to look into. */
function StockNote({ item }: { item: RequisitionItem }) {
  if (!item.catalogItem) {
    return <span className="text-xs text-gray-500 whitespace-nowrap">New item</span>;
  }
  const inStock = item.catalogItem.quantityAvailable;
  return (
    <span className={`text-xs whitespace-nowrap ${inStock > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
      {inStock > 0 ? `${inStock} in stock` : 'Out of stock'}
    </span>
  );
}

export interface RequisitionFormHandle {
  /** Close the form, first offering to save a draft when something has been entered. */
  requestClose: () => void;
}

/**
 * The digital IR form: details, items, then review. Hosted in a drawer on the
 * Requisitions page, so it reports back through callbacks rather than
 * navigating away itself. The host routes its close gestures (✕, Escape,
 * backdrop) through `requestClose`, so the form can offer to save a draft.
 */
const RequisitionForm = forwardRef<RequisitionFormHandle, {
  /** Close without saving. */
  onCancel: () => void;
  /** Called once the requisition is stored, with its id when the API returns one. */
  onSaved: (id?: string) => void;
}>(function RequisitionForm({ onCancel, onSaved }, ref) {
  const { showToast } = useToast();
  const { user } = useAuth();
  // A department head's own request needs no other department approval:
  // submitting it sends it straight to stores.
  const isHead = user?.role === 'department_head';
  const topRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState<any>(false);
  const [step, setStep] = useState(0);
  const [formData, setFormData] = useState<any>({
    title: '',
    workOrder: '',
    description: '',
    urgency: 'normal',
    forSiteId: '',
    items: [] as RequisitionItem[]
  });
  // The sites a request can be raised for. The form starts on the requester's
  // own site, or head office, which is also what the API uses when none is sent.
  const [siteOptions, setSiteOptions] = useState<any[]>([]);
  const defaultSiteId = useRef('');
  useEffect(() => {
    let cancelled = false;
    sitesAPI
      .options()
      .then((res: any) => {
        if (cancelled) return;
        setSiteOptions(res.data.data || []);
        defaultSiteId.current = res.data.defaultSiteId || '';
        setFormData((current: any) => (current.forSiteId ? current : { ...current, forSiteId: defaultSiteId.current }));
      })
      // Without the list the request still goes through, on the requester's own site.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const chosenSite = siteOptions.find((site: any) => site._id === formData.forSiteId);
  const siteName = (site: any) => (site ? `${site.code} · ${site.name}` : '');
  // Which line the item drawer is open on: an index to edit it, 'new' to add one.
  const [editingItem, setEditingItem] = useState<number | 'new' | null>(null);
  const [removingItem, setRemovingItem] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  // A draft needs a title and whole lines; submitting also needs an item.
  const submitMode = useRef(true);
  // Next checks only the step being left; saving checks every step.
  const scope = useRef<number | null>(null);
  const validation = useFormValidation(
    () => {
      const errors = validateRequisition(toPayload(formData), { submit: submitMode.current });
      if (scope.current === null) return errors;
      return Object.fromEntries(Object.entries(errors).filter(([field]) => stepOf(field) === scope.current));
    },
    // Watched for changes without the photos' contents, which are large.
    { ...formData, items: formData.items.map(withoutFileData) }
  );
  const lineError = (index: number) =>
    Object.entries(validation.errors).find(([field]) => field.startsWith(`items.${index}.`))?.[1];

  const dirty =
    !!(formData.title.trim() || formData.description.trim() || formData.workOrder.trim()) ||
    formData.urgency !== 'normal' ||
    formData.forSiteId !== defaultSiteId.current ||
    formData.items.length > 0;

  // A stray click on the backdrop should not throw away a half-filled form.
  const requestClose = () => {
    if (dirty) setConfirmClose(true);
    else onCancel();
  };

  useImperativeHandle(ref, () => ({ requestClose }));

  /** What this request is worth, used for the running total shown below. */
  const estimatedTotal = (formData.items || []).reduce(
    (sum: number, item: any) =>
      sum + (Number(item.estimatedUnitPrice) || 0) * (Number(item.quantity) || 0),
    0
  );

  /** Add a line from the item drawer, or replace the one it was editing. */
  const saveItem = (item: RequisitionItem) => {
    setFormData((current: any) => ({
      ...current,
      items:
        editingItem === 'new' || editingItem === null
          ? [...current.items, item]
          : current.items.map((existing: RequisitionItem, i: number) => (i === editingItem ? item : existing))
    }));
    setEditingItem(null);
  };

  const removeItem = (index: number) => {
    setFormData((current: any) => ({
      ...current,
      items: current.items.filter((_: RequisitionItem, i: number) => i !== index)
    }));
    setRemovingItem(null);
  };

  const goTo = (index: number) => {
    setStep(index);
    validation.reset();
    // Scrolls whichever container holds the form, page or drawer.
    topRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  /** Checks the step being left, so problems show where they are. */
  const goNext = () => {
    submitMode.current = true;
    scope.current = step;
    if (!validation.check()) return;
    goTo(Math.min(step + 1, STEPS.length - 1));
  };

  /** Checks every step, opening the first one with a problem. True when it may be sent. */
  const checkAll = (submit: boolean) => {
    submitMode.current = submit;
    scope.current = null;
    const errors = validateRequisition(toPayload(formData), { submit });
    if (!hasErrors(errors)) return true;
    const target = firstStepWithError(errors);
    if (target !== step) goTo(target);
    validation.check();
    return false;
  };

  const handleSave = async (submit = false) => {
    if (!checkAll(submit)) return;
    try {
      setLoading(true);

      const response = await api.post('/department/requisitions', {
        ...toPayload(formData),
        status: submit ? 'pending' : 'draft'
      });

      if (response.data.success) {
        showToast(
          submit ? response.data.message || 'Requisition submitted' : 'Requisition saved as draft',
          'success'
        );
        onSaved(response.data.data?._id);
      }
    } catch (error: any) {
      if (validation.fromServer(error)) {
        // Show the refused field: close the prompt, if open, and open its step.
        setConfirmClose(false);
        const target = firstStepWithError(serverFieldErrors(error) || {});
        if (target !== step) setStep(target);
      } else {
        showToast(error.response?.data?.message || 'Failed to save requisition', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  /** "Save draft" from the close prompt. A draft still needs a title, so send the user to it. */
  const saveDraftAndClose = async () => {
    if (hasErrors(validateRequisition(toPayload(formData)))) setConfirmClose(false);
    // On success onSaved closes the drawer; on failure the prompt stays for another try.
    await handleSave(false);
  };

  return (
    <div ref={topRef} className="scroll-mt-6">
      <FormSteps
        steps={isHead ? STEPS.map((s, i) => (i === STEPS.length - 1 ? { ...s, description: 'Check, then send to Stores' } : s)) : STEPS}
        current={step}
        onSelect={goTo}
        variant="track"
      />

      {/* Form */}
      <form
        ref={validation.formRef}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step < STEPS.length - 1) goNext();
          else handleSave(true);
        }}
        onKeyDown={(e) => {
          // Enter in a field moves on a step instead of submitting early.
          const target = e.target as HTMLElement;
          if (e.key === 'Enter' && target.tagName === 'INPUT' && step < STEPS.length - 1) {
            e.preventDefault();
            goNext();
          }
        }}
        className="space-y-6"
      >
        {/* Basic Info */}
        {step === 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={formData.title}
              onChange={(e: any) => setFormData({ ...formData, title: e.target.value })}
              placeholder="e.g., Office Supplies for Q1"
              maxLength={TEXT_LIMITS.short}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
              {...validation.invalid('title')}
            />
            <FieldError message={validation.errors.title} />
          </div>
          
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-2">Description</label>
            <textarea
              value={formData.description}
              onChange={(e: any) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Provide additional details..."
              rows={3}
              maxLength={TEXT_LIMITS.long}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
              {...(validation.errors.description || validation.errors.justification ? { 'aria-invalid': true as const } : {})}
            />
            <FieldError message={validation.errors.description || validation.errors.justification} />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Work Order</label>
            <input
              type="text"
              value={formData.workOrder}
              onChange={(e: any) => setFormData({ ...formData, workOrder: e.target.value })}
              placeholder="Job / project reference"
              maxLength={TEXT_LIMITS.name}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
              {...validation.invalid('workOrder')}
            />
            <FieldError message={validation.errors.workOrder} />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Urgency</label>
            <select
              value={formData.urgency}
              onChange={(e: any) => setFormData({ ...formData, urgency: e.target.value })}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
              {...validation.invalid('urgency')}
            >
              <option value="normal">Normal</option>
              <option value="high">High Priority</option>
            </select>
            <FieldError message={validation.errors.urgency} />
          </div>

          {siteOptions.length > 0 && (
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-2">Site</label>
              <select
                value={formData.forSiteId}
                onChange={(e: any) => setFormData({ ...formData, forSiteId: e.target.value })}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
                {...validation.invalid('forSiteId')}
              >
                {!defaultSiteId.current && <option value="">Select a site</option>}
                {siteOptions.map((site: any) => (
                  <option key={site._id} value={site._id}>{siteName(site)}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-500">The site this request is for. Its cost is reported against this site.</p>
              <FieldError message={validation.errors.forSiteId} />
            </div>
          )}
        </div>
        )}

        {/* Items */}
        {step === 1 && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <label className="text-sm font-medium text-gray-700">
              Items <span className="text-red-500">*</span>
            </label>
            <button
              type="button"
              onClick={() => setEditingItem('new')}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-primary text-white rounded-lg font-medium hover:bg-primary-dark transition-colors"
            >
              <Plus className="h-4 w-4" />
              Add Item
            </button>
          </div>
          <FieldError message={validation.errors.items} className="-mt-2 mb-3" />

          {formData.items.length === 0 ? (
            <div className={`text-center py-10 border border-dashed rounded-xl ${validation.errors.items ? 'border-red-300' : 'border-gray-300'}`}>
              <Package className="h-10 w-10 text-gray-300 mx-auto mb-3" />
              <p className="text-sm text-gray-500">No items yet.</p>
              <button
                type="button"
                onClick={() => setEditingItem('new')}
                className="mt-3 text-sm text-primary font-medium hover:underline"
              >
                Add the first item
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">#</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Stores</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Qty</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Est. unit</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Line total</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {formData.items.map((item: RequisitionItem, index: number) => {
                    const lineTotal = (Number(item.estimatedUnitPrice) || 0) * (Number(item.quantity) || 0);
                    return (
                      <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                        <td className="py-2 px-3 border-b border-gray-100 text-gray-500 tabular-nums">{index + 1}</td>
                        <td className="py-2 px-3 border-b border-gray-100 text-gray-900">
                          {item.description}
                          {item.specification && <span className="block text-xs text-gray-500">{item.specification}</span>}
                          <FieldError message={lineError(index)} />
                        </td>
                        <td className="py-2 px-3 border-b border-gray-100"><StockNote item={item} /></td>
                        <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums whitespace-nowrap">{item.quantity} {item.unit}</td>
                        <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums whitespace-nowrap">
                          {Number(item.estimatedUnitPrice) ? formatCurrency(Number(item.estimatedUnitPrice), getCurrentSbuCurrency()) : '—'}
                        </td>
                        <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums font-medium whitespace-nowrap">
                          {lineTotal ? formatCurrency(lineTotal, getCurrentSbuCurrency()) : '—'}
                        </td>
                        <td className="py-2 px-3 border-b border-gray-100">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItem(index)}
                              className="px-2 py-1 text-xs border border-primary rounded bg-primary text-white hover:bg-primary-dark transition-colors"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemovingItem(index)}
                              className="px-2 py-1 text-xs border border-red-200 rounded text-red-700 hover:bg-red-50 transition-colors"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Running total, so the requester sees the size of what they are
              asking for before it reaches an approver. */}
          {estimatedTotal > 0 && (
            <div className="mt-4 flex items-center justify-end gap-3 text-sm">
              <span className="text-gray-500">Estimated total</span>
              <span className="text-lg font-semibold text-gray-900 tabular-nums">
                {formatCurrency(estimatedTotal, getCurrentSbuCurrency())}
              </span>
            </div>
          )}
          {estimatedTotal === 0 && (formData.items || []).length > 0 && (
            <p className="mt-3 text-xs text-gray-500 text-right">
              Add estimated prices so this request can be checked against your department budget.
            </p>
          )}
        </div>
        )}

        {/* Review: everything the approver will see, before it is sent. */}
        {step === 2 && (
          <div className="space-y-6">
            <dl className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="md:col-span-2">
                <dt className="text-gray-500">Title</dt>
                <dd className="font-medium text-gray-900">{formData.title}</dd>
              </div>
              {formData.description && (
                <div className="md:col-span-2">
                  <dt className="text-gray-500">Description</dt>
                  <dd className="text-gray-900 whitespace-pre-line">{formData.description}</dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500">Work Order</dt>
                <dd className="text-gray-900">{formData.workOrder || '—'}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Urgency</dt>
                <dd className="text-gray-900">{formData.urgency === 'high' ? 'High Priority' : 'Normal'}</dd>
              </div>
              {chosenSite && (
                <div className="md:col-span-2">
                  <dt className="text-gray-500">Site</dt>
                  <dd className="text-gray-900">{siteName(chosenSite)}</dd>
                </div>
              )}
            </dl>

            <div className="overflow-x-auto rounded-xl border border-gray-100">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Stores</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Qty</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Est. unit</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {formData.items
                    .filter((item: any) => item.description.trim())
                    .map((item: any, index: number) => {
                      const lineTotal = (Number(item.estimatedUnitPrice) || 0) * (Number(item.quantity) || 0);
                      return (
                        <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                          <td className="py-2 px-3 border-b border-gray-100 text-gray-900">
                            {item.description}
                            {item.specification && <span className="block text-xs text-gray-500">{item.specification}</span>}
                          </td>
                          <td className="py-2 px-3 border-b border-gray-100"><StockNote item={item} /></td>
                          <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums">{item.quantity} {item.unit}</td>
                          <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums">
                            {Number(item.estimatedUnitPrice) ? formatCurrency(Number(item.estimatedUnitPrice), getCurrentSbuCurrency()) : '—'}
                          </td>
                          <td className="py-2 px-3 border-b border-gray-100 text-right tabular-nums font-medium">
                            {lineTotal ? formatCurrency(lineTotal, getCurrentSbuCurrency()) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-3 text-sm">
              <span className="text-gray-500">Estimated total</span>
              <span className="text-lg font-semibold text-gray-900 tabular-nums">
                {estimatedTotal > 0 ? formatCurrency(estimatedTotal, getCurrentSbuCurrency()) : '—'}
              </span>
            </div>
            <SpecMissingNote items={formData.items} />
            <p className="text-xs text-gray-500">
              {isHead
                ? 'As department head, yours needs no other department approval: submitting sends it straight to Stores.'
                : 'Submitting sends this to your department head for approval.'}{' '}
              Save a draft to finish it later.
            </p>
          </div>
        )}

        <FormStepNav
          current={step}
          total={STEPS.length}
          onBack={() => goTo(step - 1)}
          onNext={goNext}
          onCancel={requestClose}
          finishLabel={loading ? 'Submitting...' : isHead ? 'Send to Stores' : 'Submit for Approval'}
          submitting={loading}
          size="sm"
          extra={
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={loading}
              className="flex items-center justify-center gap-1.5 px-3 py-[7px] text-sm border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Save className="h-4 w-4" />
              Save Draft
            </button>
          }
        />
      </form>

      {editingItem !== null && (
        <RequisitionItemDrawer
          item={editingItem === 'new' ? null : formData.items[editingItem]}
          onClose={() => setEditingItem(null)}
          onSubmit={saveItem}
        />
      )}

      <ConfirmModal
        isOpen={removingItem !== null}
        onClose={() => setRemovingItem(null)}
        onConfirm={() => removingItem !== null && removeItem(removingItem)}
        title="Delete this item?"
        message={
          removingItem !== null
            ? `"${formData.items[removingItem]?.description}" will be removed from this requisition.`
            : ''
        }
        confirmText="Delete"
      />

      <Modal
        isOpen={confirmClose}
        onClose={() => !loading && setConfirmClose(false)}
        size="sm"
        title="Save this requisition?"
        footer={
          <>
            <button
              type="button"
              onClick={onCancel}
              disabled={loading}
              className="mr-auto px-4 py-2.5 text-sm font-medium text-red-700 border border-red-200 rounded-xl hover:bg-red-50 transition-colors disabled:opacity-50"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              disabled={loading}
              className="px-4 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-xl hover:bg-gray-50 transition-colors disabled:opacity-50"
            >
              Keep editing
            </button>
            <button
              type="button"
              onClick={saveDraftAndClose}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-primary rounded-xl hover:bg-primary-dark transition-colors disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {loading ? 'Saving...' : 'Save draft'}
            </button>
          </>
        }
      >
        <p className="text-sm text-gray-600">
          You have unsaved changes. Save them as a draft to finish later, or discard them.
        </p>
      </Modal>
    </div>
  );
});

export default RequisitionForm;

