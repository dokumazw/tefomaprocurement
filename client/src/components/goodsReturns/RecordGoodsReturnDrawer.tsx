import React, { useEffect, useMemo, useState } from 'react';
import {
  GOODS_RETURN_METHODS,
  GOODS_RETURN_METHOD_LABELS,
  GOODS_RETURN_TEXT_LIMITS,
  TEXT_LIMITS,
  goodsReturnBalance,
  isGoodsReturnOverdue,
  todayKey,
  validateGoodsReturn,
  type GoodsReturnMethod
} from '@fossil/shared';
import { CheckCircle, Loader2, Printer } from 'lucide-react';

import Drawer from '../Drawer';
import FieldError from '../FieldError';
import { useToast } from '../Toast';
import { useFormValidation } from '../../lib/useFormValidation';
import { goodsReturnsAPI, openGoodsReturnNote } from '../../services/goodsReturns.service';

interface FormValues {
  returnedAt: string;
  method: GoodsReturnMethod;
  takenBy: { name: string; idNumber: string; vehicleRegistration: string };
  notes: string;
  /** Quantity going back on each rejected line, as typed, by the line's id. */
  quantities: Record<string, string>;
}

const inputClass =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary';

const formatDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-ZA') : '');

/**
 * Records rejected goods leaving for the supplier, from a voucher with goods
 * still on site. Each rejected line starts with all of what is left on it;
 * lowering a line to 0 leaves it for a later return. Once saved, the Goods
 * Return Note can be printed for whoever is taking the goods to sign.
 */
export default function RecordGoodsReturnDrawer({
  isOpen,
  delivery,
  onClose,
  onSaved
}: {
  isOpen: boolean;
  /** The voucher: a delivery as the deliveries list sends it, or a row of the returns register. */
  delivery: any;
  onClose: () => void;
  /** Called with the voucher's updated returns row once the return is saved. */
  onSaved?: (row: any) => void;
}) {
  const { showToast } = useToast();
  const balance = useMemo(() => goodsReturnBalance(delivery), [delivery]);
  const lines = useMemo(() => {
    // The register's rows carry the unit; a plain delivery does not.
    const units = new Map<string, string>(
      (delivery?.lines || []).map((line: any) => [String(line.deliveryItem), line.unit])
    );
    return balance.lines.filter((line) => line.outstanding > 0).map((line) => ({ ...line, unit: units.get(line.deliveryItem) || '' }));
  }, [balance, delivery]);
  const returnable = useMemo(
    () => Object.fromEntries(balance.lines.map((line) => [line.deliveryItem, line.outstanding])) as Record<string, number>,
    [balance]
  );

  const blank = (): FormValues => ({
    returnedAt: todayKey(),
    method: 'supplier_collected',
    takenBy: { name: '', idNumber: '', vehicleRegistration: '' },
    notes: '',
    quantities: Object.fromEntries(lines.map((line) => [line.deliveryItem, String(line.outstanding)]))
  });

  const [values, setValues] = useState<FormValues>(blank);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ returnId: string; returnNumber: string; message: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  const payload = (v: FormValues) => ({
    returnedAt: v.returnedAt,
    method: v.method,
    takenBy: {
      name: v.takenBy.name.trim(),
      idNumber: v.takenBy.idNumber.trim() || undefined,
      vehicleRegistration: v.takenBy.vehicleRegistration.trim() || undefined
    },
    notes: v.notes.trim() || undefined,
    // Every line goes, in the order shown, so a message lands on its row; the API skips the zeros.
    items: lines.map((line) => ({ deliveryItem: line.deliveryItem, quantity: v.quantities[line.deliveryItem] ?? '' }))
  });

  const form = useFormValidation(
    (v: FormValues) => validateGoodsReturn(payload(v), { returnable, receivedOn: delivery?.deliveryDate }),
    values
  );

  useEffect(() => {
    if (!isOpen) return;
    setValues(blank());
    setSaved(null);
    form.reset();
    // Opened afresh for each voucher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, delivery?._id]);

  const setTakenBy = (field: keyof FormValues['takenBy'], value: string) =>
    setValues((prev) => ({ ...prev, takenBy: { ...prev.takenBy, [field]: value } }));

  const save = async () => {
    if (!form.check()) return;
    try {
      setSaving(true);
      const res = await goodsReturnsAPI.record(String(delivery._id), payload(values));
      const data = res.data?.data || {};
      setSaved({
        returnId: String(data.returnId || ''),
        returnNumber: data.returnNumber || '',
        message: res.data?.message || 'Return recorded'
      });
      showToast(res.data?.message || 'Return recorded', 'success');
      onSaved?.(data.delivery);
    } catch (error: any) {
      if (!form.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to record the return', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const printNote = async () => {
    if (!saved?.returnId) return;
    try {
      setPrinting(true);
      await openGoodsReturnNote(String(delivery._id), saved.returnId, saved.returnNumber);
    } catch (error: any) {
      showToast(error.message, 'error');
    } finally {
      setPrinting(false);
    }
  };

  const overdue = isGoodsReturnOverdue(delivery?.returnDeadline);
  const supplierName = delivery?.supplier?.companyName || delivery?.purchaseOrder?.supplier?.companyName || 'the supplier';

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title="Record return to supplier"
      subtitle={`GRV ${delivery?.grvNumber || '-'} · ${supplierName}`}
      size="lg"
      footer={
        saved ? (
          <>
            <button
              type="button"
              onClick={printNote}
              disabled={printing}
              className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              Print return note
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark"
            >
              Done
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || lines.length === 0}
              className="flex items-center gap-2 px-4 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Record return
            </button>
          </>
        )
      }
    >
      {saved ? (
        <div className="bg-green-50 border border-green-200 rounded-xl p-4 flex items-start gap-3">
          <CheckCircle className="h-5 w-5 text-green-600 mt-0.5" />
          <div>
            <p className="font-medium text-green-800">Return {saved.returnNumber} recorded</p>
            <p className="text-sm text-green-700 mt-1">{saved.message}</p>
            <p className="text-sm text-green-700 mt-1">
              Print the goods return note for {values.takenBy.name.trim() || 'the person taking the goods'} to sign.
            </p>
          </div>
        </div>
      ) : lines.length === 0 ? (
        <p className="text-sm text-gray-500">Everything rejected on this voucher has already gone back.</p>
      ) : (
        <form
          ref={form.formRef}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="space-y-5"
        >
          {delivery?.returnDeadline && (
            <p className={`text-sm ${overdue ? 'text-red-700' : 'text-gray-600'}`}>
              {overdue ? 'The return deadline passed on ' : 'To go back by '}
              <strong>{formatDate(delivery.returnDeadline)}</strong>.
            </p>
          )}

          <div>
            <label className="text-sm font-medium text-gray-700 mb-2 block">Goods going back</label>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary">Item</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Rejected</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Already back</th>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Going back now</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={line.deliveryItem} className="odd:bg-white even:bg-primary/[0.035]">
                      <td className="py-2 px-3 border-b border-gray-100">
                        <p className="text-gray-900">{line.description}</p>
                        {line.rejectionReason && <p className="text-xs text-red-600">{line.rejectionReason}</p>}
                        <FieldError message={form.errors[`items.${index}.deliveryItem`]} />
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                        {line.rejected} {line.unit}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap text-gray-600">
                        {line.returned} {line.unit}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            max={line.outstanding}
                            step="any"
                            value={values.quantities[line.deliveryItem] ?? ''}
                            onChange={(e) =>
                              setValues((prev) => ({
                                ...prev,
                                quantities: { ...prev.quantities, [line.deliveryItem]: e.target.value }
                              }))
                            }
                            className="w-24 px-2 py-1.5 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                            aria-label={`Quantity of ${line.description} going back`}
                            {...form.invalid(`items.${index}.quantity`)}
                          />
                          <span className="text-xs text-gray-500 whitespace-nowrap">of {line.outstanding} left</span>
                        </div>
                        <FieldError message={form.errors[`items.${index}.quantity`]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <FieldError message={form.errors.items} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Date returned <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={values.returnedAt}
                max={todayKey()}
                onChange={(e) => setValues((prev) => ({ ...prev, returnedAt: e.target.value }))}
                className={inputClass}
                {...form.invalid('returnedAt')}
              />
              <FieldError message={form.errors.returnedAt} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                How <span className="text-red-500">*</span>
              </label>
              <select
                value={values.method}
                onChange={(e) => setValues((prev) => ({ ...prev, method: e.target.value as GoodsReturnMethod }))}
                className={inputClass}
                {...form.invalid('method')}
              >
                {GOODS_RETURN_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {GOODS_RETURN_METHOD_LABELS[method]}
                  </option>
                ))}
              </select>
              <FieldError message={form.errors.method} />
            </div>
          </div>

          <div className="border border-gray-200 rounded-xl p-4">
            <label className="block text-sm font-semibold text-gray-800 mb-1">
              {values.method === 'supplier_collected' ? 'Collected by' : 'Received at the supplier by'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <p className="text-xs text-gray-500 mb-3">
              {values.method === 'supplier_collected'
                ? "The supplier's driver or representative who took the goods. They sign the return note."
                : 'Whoever took the goods in at the supplier. They sign the return note.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Full name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={values.takenBy.name}
                  onChange={(e) => setTakenBy('name', e.target.value)}
                  maxLength={TEXT_LIMITS.name}
                  placeholder="e.g. John Moyo"
                  className={inputClass}
                  {...form.invalid('takenBy.name')}
                />
                <FieldError message={form.errors['takenBy.name']} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">ID number</label>
                <input
                  type="text"
                  value={values.takenBy.idNumber}
                  onChange={(e) => setTakenBy('idNumber', e.target.value)}
                  maxLength={GOODS_RETURN_TEXT_LIMITS.idNumber}
                  placeholder="National ID / licence"
                  className={inputClass}
                  {...form.invalid('takenBy.idNumber')}
                />
                <FieldError message={form.errors['takenBy.idNumber']} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Vehicle registration</label>
                <input
                  type="text"
                  value={values.takenBy.vehicleRegistration}
                  onChange={(e) => setTakenBy('vehicleRegistration', e.target.value)}
                  maxLength={GOODS_RETURN_TEXT_LIMITS.vehicle}
                  placeholder="e.g. AEB 1234"
                  className={inputClass}
                  {...form.invalid('takenBy.vehicleRegistration')}
                />
                <FieldError message={form.errors['takenBy.vehicleRegistration']} />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
            <textarea
              value={values.notes}
              onChange={(e) => setValues((prev) => ({ ...prev, notes: e.target.value }))}
              rows={2}
              maxLength={TEXT_LIMITS.long}
              placeholder="Condition on leaving, credit note expected, anything the supplier said..."
              className={`${inputClass} resize-none`}
              {...form.invalid('notes')}
            />
            <FieldError message={form.errors.notes} />
          </div>

          <p className="text-xs text-gray-500">
            Rejected goods never went into stock, so recording the return does not change stock. The supplier and
            procurement are told.
          </p>
        </form>
      )}
    </Drawer>
  );
}
