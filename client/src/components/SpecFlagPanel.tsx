import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, CheckCircle2, Loader2, MessageSquarePlus } from 'lucide-react';
import { SPEC_INCOMPLETE_LABEL, TEXT_LIMITS, validateSpecDetail, validateSpecFlagClosure } from '@fossil/shared';
import EquipmentDetailsPanel from './EquipmentDetailsPanel';
import FieldError from './FieldError';
import SpecFlagRaiseModal from './SpecFlagRaiseModal';
import { usePrompt } from './PromptModal';
import { useToast } from './Toast';
import { useFormValidation } from '../lib/useFormValidation';
import { specFlagsAPI } from '../services/specFlags.service';

/** When, in Zimbabwe time, wherever the screen is. */
const when = (value?: string | null): string =>
  value
    ? new Date(value).toLocaleString('en-ZA', {
        timeZone: 'Africa/Harare',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : '';

const lineName = (flag: any): string =>
  flag.lineNumber
    ? `Item ${flag.lineNumber}${flag.lineDescription ? ` — ${flag.lineDescription}` : ''}`
    : flag.lineId
      ? 'An item since removed'
      : 'The whole request';

const inputClass =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary';

/**
 * The requester's answer to one flag. For an item: a specification, equipment
 * details or photos, which are added to the item; for the whole request, a
 * note. Both close the flag.
 */
function SupplyDetailForm({
  requisitionId,
  flag,
  attachmentCount,
  onCancel,
  onDone
}: {
  requisitionId: string;
  flag: any;
  attachmentCount: number;
  onCancel: () => void;
  onDone: () => void;
}) {
  const { showToast } = useToast();
  const wholeRequest = !flag.lineId;
  const [specification, setSpecification] = useState('');
  const [equipment, setEquipment] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const options = { wholeRequest, existingAttachments: attachmentCount };
  // Watched without the photos' contents, which are large; checked with them.
  const form = useFormValidation(
    () => validateSpecDetail({ specification, equipment, attachments, note }, options),
    { specification, equipment, note, photos: attachments.map((a) => [a.fileName, a.kind, a.caption]) }
  );

  const save = async () => {
    if (!form.check()) return;
    try {
      setSaving(true);
      const res = await specFlagsAPI.supply(
        requisitionId,
        flag._id,
        wholeRequest ? { note: note.trim() } : { specification: specification.trim(), equipment, attachments, note: note.trim() }
      );
      showToast(res.data?.message || 'Detail saved', 'success');
      onDone();
    } catch (error: any) {
      if (!form.fromServer(error)) showToast(error.response?.data?.message || 'Could not save the detail', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={form.formRef} className="mt-3 space-y-3 rounded-xl border border-gray-200 bg-gray-50/60 p-3">
      {wholeRequest ? (
        <div>
          <label htmlFor={`spec-note-${flag._id}`} className="block text-xs font-medium text-gray-700 mb-1">
            The detail asked for
          </label>
          <textarea
            id={`spec-note-${flag._id}`}
            rows={3}
            autoFocus
            value={note}
            maxLength={TEXT_LIMITS.long}
            onChange={(e) => setNote(e.target.value)}
            className={inputClass}
            {...form.invalid('note')}
          />
          <FieldError message={form.errors.note} />
        </div>
      ) : (
        <>
          <p className="text-xs text-gray-500">
            What you add here goes onto the item, after what it already says. Give whatever is to hand: a
            specification, the machine's details, or a photo.
          </p>
          <div>
            <label htmlFor={`spec-text-${flag._id}`} className="block text-xs font-medium text-gray-700 mb-1">
              Specification
            </label>
            <textarea
              id={`spec-text-${flag._id}`}
              rows={3}
              autoFocus
              value={specification}
              maxLength={TEXT_LIMITS.long}
              onChange={(e) => setSpecification(e.target.value)}
              placeholder="Size, model, part number, rating, colour, standard…"
              className={inputClass}
              {...form.invalid('specification')}
            />
            <FieldError message={form.errors.specification} />
          </div>
          <EquipmentDetailsPanel
            equipment={equipment}
            attachments={attachments}
            onEquipmentChange={(key, value) => setEquipment((current) => ({ ...current, [key]: value }))}
            onAttachmentsChange={setAttachments}
            errors={form.errors}
          />
          <div>
            <label htmlFor={`spec-note-${flag._id}`} className="block text-xs font-medium text-gray-700 mb-1">
              Note <span className="font-normal text-gray-400">(optional)</span>
            </label>
            <input
              id={`spec-note-${flag._id}`}
              type="text"
              value={note}
              maxLength={TEXT_LIMITS.long}
              onChange={(e) => setNote(e.target.value)}
              className={inputClass}
              {...form.invalid('note')}
            />
            <FieldError message={form.errors.note} />
          </div>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 text-xs font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-white transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save detail
        </button>
      </div>
    </div>
  );
}

/**
 * Shown on the requisition page. `onChanged` reloads the requisition after
 * this panel changes it.
 *
 * Lists what has been said to be missing from the request: open requests for
 * detail first, with who asked and why, and the form for the requester to
 * supply it; closed ones folded away. The head of the department, stores and
 * procurement can ask for more from here. Nothing here holds the requisition up.
 */
export default function SpecFlagPanel({ requisition, onChanged }: { requisition: any; onChanged?: () => void }) {
  const { showToast } = useToast();
  const { ask, promptElement } = usePrompt();
  const [data, setData] = useState<any>(null);
  const [supplying, setSupplying] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [raising, setRaising] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const requisitionId = requisition?._id;

  const load = async () => {
    if (!requisitionId) return;
    try {
      const res = await specFlagsAPI.forRequisition(requisitionId);
      setData(res.data?.data || null);
    } catch {
      // The rest of the page does not depend on this; it simply stays hidden.
      setData(null);
    }
  };

  useEffect(() => {
    load();
  }, [requisitionId, requisition?.updatedAt]);

  const changed = () => {
    setSupplying(null);
    load();
    onChanged?.();
  };

  const closeFlag = async (flag: any) => {
    const answer = await ask({
      title: 'Close this request for detail',
      message: (
        <>
          <span className="font-medium text-gray-800">{lineName(flag)}.</span> {flag.reason}
        </>
      ),
      fields: [
        {
          name: 'note',
          label: 'Why no more detail is needed',
          multiline: true,
          maxLength: TEXT_LIMITS.long,
          requiredMessage: 'Say why no more detail is needed',
          validate: (value) => validateSpecFlagClosure({ note: value }).note || ''
        }
      ],
      confirmLabel: 'Close it'
    });
    if (!answer) return;
    try {
      setClosing(flag._id);
      const res = await specFlagsAPI.close(requisitionId, flag._id, { note: answer.note });
      showToast(res.data?.message || 'Closed', 'success');
      changed();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Could not close it', 'error');
    } finally {
      setClosing(null);
    }
  };

  if (!data) return null;
  const flags: any[] = data.flags || [];
  const open = flags.filter((flag) => flag.open);
  const closed = flags.filter((flag) => !flag.open);
  if (flags.length === 0 && !data.canFlag) return null;

  const attachmentCountOf = (flag: any): number =>
    (data.lines || []).find((line: any) => String(line._id) === String(flag.lineId))?.attachmentCount || 0;

  const raiseButton = data.canFlag && (
    <button
      type="button"
      onClick={() => setRaising(true)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-300 text-gray-700 bg-white rounded-lg hover:bg-gray-50 transition-colors whitespace-nowrap"
    >
      <MessageSquarePlus className="h-3.5 w-3.5" />
      Ask for more detail
    </button>
  );

  const modal = (
    <SpecFlagRaiseModal
      isOpen={raising}
      onClose={() => setRaising(false)}
      requisitionId={requisitionId}
      requisitionNumber={data.requisitionNumber}
      lines={data.lines || []}
      onRaised={changed}
    />
  );

  const closedList = closed.length > 0 && (
    <div className={open.length > 0 ? 'mt-3 pt-3 border-t border-amber-200/70' : ''}>
      <button
        type="button"
        onClick={() => setShowClosed(!showClosed)}
        className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-900"
      >
        {showClosed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        {closed.length === 1 ? '1 closed request for detail' : `${closed.length} closed requests for detail`}
      </button>
      {showClosed && (
        <ul className="mt-2 space-y-2">
          {closed.map((flag) => (
            <li key={flag._id} className="rounded-lg bg-white/80 border border-gray-100 px-3 py-2 text-xs text-gray-600">
              <p>
                <span className="font-medium text-gray-800">{lineName(flag)}</span> · {flag.sourceLabel}
                {flag.raisedBy?.name ? ` (${flag.raisedBy.name})` : ''}: {flag.reason}
              </p>
              <p className="mt-1 flex items-start gap-1 text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-px" />
                <span>
                  {flag.resolution || 'Closed'} — {flag.resolvedBy?.name || 'closed automatically'}, {when(flag.resolvedAt)}
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  // Nothing open: a quiet line, with the way to ask and what was asked before.
  if (open.length === 0) {
    return (
      <section className="mb-5 rounded-2xl border border-gray-100 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-500">
            {closed.length > 0 ? 'Every request for more detail has been answered.' : 'No one has asked for more detail on this request.'}
          </p>
          {raiseButton}
        </div>
        {closedList}
        {modal}
        {promptElement}
      </section>
    );
  }

  return (
    <section className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/60 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <h2 className="font-semibold text-gray-900">
              {SPEC_INCOMPLETE_LABEL}
              <span className="ml-2 text-xs font-medium text-amber-800">{open.length} open</span>
            </h2>
            <p className="text-xs text-gray-600">
              {data.isRequester && data.live
                ? 'A supplier may not be able to quote without this. Add what you can; the request carries on meanwhile.'
                : 'The requester has been asked for this. The request carries on meanwhile.'}
            </p>
          </div>
        </div>
        {raiseButton}
      </div>

      <ul className="mt-3 space-y-2">
        {open.map((flag) => (
          <li key={flag._id} className="rounded-xl border border-amber-100 bg-white px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900">{lineName(flag)}</p>
                <p className="mt-0.5 text-sm text-gray-700 whitespace-pre-line">{flag.reason}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {flag.sourceLabel}
                  {flag.raisedBy?.name ? ` — ${flag.raisedBy.name}` : ''} · {when(flag.raisedAt)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {flag.canSupply && supplying !== flag._id && (
                  <button
                    type="button"
                    onClick={() => setSupplying(flag._id)}
                    className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors whitespace-nowrap"
                  >
                    Add detail
                  </button>
                )}
                {flag.canClose && (
                  <button
                    type="button"
                    onClick={() => closeFlag(flag)}
                    disabled={closing === flag._id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {closing === flag._id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Close
                  </button>
                )}
              </div>
            </div>
            {supplying === flag._id && (
              <SupplyDetailForm
                requisitionId={requisitionId}
                flag={flag}
                attachmentCount={attachmentCountOf(flag)}
                onCancel={() => setSupplying(null)}
                onDone={changed}
              />
            )}
          </li>
        ))}
      </ul>

      {closedList}
      {modal}
      {promptElement}
    </section>
  );
}
