import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { TEXT_LIMITS, validateSpecFlag } from '@fossil/shared';
import { Modal, ModalFooter } from './Modal';
import FieldError from './FieldError';
import { useToast } from './Toast';
import { useFormValidation } from '../lib/useFormValidation';
import { specFlagsAPI } from '../services/specFlags.service';

export interface SpecFlagLine {
  _id: string;
  description?: string;
}

/**
 * Asking the requester for detail a supplier would need: which item (or the
 * whole request) and what is missing. Used on the requisition page and from
 * the stores queue. The requisition carries on while the question is open.
 */
export default function SpecFlagRaiseModal({
  isOpen,
  onClose,
  requisitionId,
  requisitionNumber,
  lines,
  onRaised
}: {
  isOpen: boolean;
  onClose: () => void;
  requisitionId: string;
  requisitionNumber?: string;
  lines: SpecFlagLine[];
  onRaised?: () => void;
}) {
  const { showToast } = useToast();
  const [lineId, setLineId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const form = useFormValidation(validateSpecFlag, { reason, lineId });

  useEffect(() => {
    if (!isOpen) return;
    setLineId('');
    setReason('');
    form.reset();
  }, [isOpen]);

  const save = async () => {
    if (!form.check()) return;
    try {
      setSaving(true);
      const res = await specFlagsAPI.raise(requisitionId, { reason: reason.trim(), ...(lineId ? { lineId } : {}) });
      showToast(res.data?.message || 'The requester has been asked for more detail', 'success');
      onClose();
      onRaised?.();
    } catch (error: any) {
      if (!form.fromServer(error)) showToast(error.response?.data?.message || 'Could not ask for more detail', 'error');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Ask for more detail"
      subtitle={requisitionNumber ? `Requisition ${requisitionNumber}` : undefined}
    >
      <div ref={form.formRef} className="space-y-4">
        <p className="text-sm text-gray-600">
          The requester is asked to add it. The requisition is not held up while they do.
        </p>

        <div>
          <label htmlFor="spec-flag-line" className="block text-sm font-medium text-gray-700 mb-1">
            Which item
          </label>
          <select
            id="spec-flag-line"
            value={lineId}
            onChange={(e) => setLineId(e.target.value)}
            className={`${inputClass} bg-white`}
            {...form.invalid('lineId')}
          >
            <option value="">The whole request</option>
            {lines.map((line, index) => (
              <option key={line._id} value={line._id}>
                {`Item ${index + 1}${line.description ? ` — ${line.description}` : ''}`}
              </option>
            ))}
          </select>
          <FieldError message={form.errors.lineId} />
        </div>

        <div>
          <label htmlFor="spec-flag-reason" className="block text-sm font-medium text-gray-700 mb-1">
            What is missing
          </label>
          <textarea
            id="spec-flag-reason"
            rows={3}
            autoFocus
            value={reason}
            maxLength={TEXT_LIMITS.long}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Which size and pressure rating? A photo of the old part would help."
            className={inputClass}
            {...form.invalid('reason')}
          />
          <FieldError message={form.errors.reason} />
        </div>

        <ModalFooter>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Ask the requester
          </button>
        </ModalFooter>
      </div>
    </Modal>
  );
}
