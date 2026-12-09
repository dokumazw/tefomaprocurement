import React, { useEffect, useState } from 'react';
import { Loader2, MessageCircleQuestion } from 'lucide-react';
import {
  CLARIFICATION_TEXT_MAX_LENGTH,
  CLARIFICATION_TOPIC_LABELS,
  validateClarificationAnswer,
  type ClarificationTopic
} from '@fossil/shared';
import { clarificationsAPI } from '../services/clarifications.service';
import { useFormValidation } from '../lib/useFormValidation';
import FieldError from './FieldError';
import { useToast } from './Toast';

const when = (value?: string | null) => (value ? new Date(value).toLocaleString('en-ZA') : '');

/**
 * The answer form for one question. Shared with every invited supplier unless
 * procurement chooses to answer only the one who asked.
 */
function AnswerForm({
  rfqId,
  clarification,
  onSaved,
  onCancel
}: {
  rfqId: string;
  clarification: any;
  onSaved: () => void;
  /** Present when correcting an answer already given. */
  onCancel?: () => void;
}) {
  const { showToast } = useToast();
  const [answer, setAnswer] = useState<string>(clarification.answer || '');
  const [shared, setShared] = useState<boolean>(clarification.answered ? clarification.shared : true);
  const [saving, setSaving] = useState(false);
  const form = useFormValidation(validateClarificationAnswer, { answer, shared });
  const name = `clarification-audience-${clarification._id}`;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.check()) return;
    try {
      setSaving(true);
      const res = await clarificationsAPI.answer(rfqId, clarification._id, { answer: answer.trim(), shared });
      showToast(res.data.message || 'Answer sent', 'success');
      onSaved();
    } catch (error: any) {
      if (!form.fromServer(error)) {
        showToast(error.response?.data?.message || 'Could not send the answer', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form ref={form.formRef} onSubmit={save} noValidate className="mt-3 space-y-2">
      <label htmlFor={`clarification-answer-${clarification._id}`} className="sr-only">
        Answer
      </label>
      <textarea
        id={`clarification-answer-${clarification._id}`}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        rows={3}
        maxLength={CLARIFICATION_TEXT_MAX_LENGTH}
        placeholder="Write the answer…"
        className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-primary outline-none resize-y"
        {...form.invalid('answer')}
      />
      <FieldError message={form.errors.answer} />

      <fieldset className="space-y-1">
        <legend className="sr-only">Who sees this answer</legend>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input
            type="radio"
            name={name}
            checked={shared}
            onChange={() => setShared(true)}
            className="mt-0.5 text-primary focus:ring-primary"
          />
          <span>
            Share with every invited supplier
            <span className="block text-xs text-gray-500">
              They all see the question and the answer. The supplier who asked is not named.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input
            type="radio"
            name={name}
            checked={!shared}
            onChange={() => setShared(false)}
            className="mt-0.5 text-primary focus:ring-primary"
          />
          <span>
            Answer only {clarification.supplier?.companyName || 'this supplier'}
            <span className="block text-xs text-gray-500">No other supplier sees the question or the answer.</span>
          </span>
        </label>
        <FieldError message={form.errors.shared} />
      </fieldset>

      <div className="flex justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50 flex items-center gap-2"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {clarification.answered ? 'Save answer' : 'Send answer'}
        </button>
      </div>
    </form>
  );
}

/**
 * The questions section of procurement's RFQ page: what suppliers asked, the
 * answers given, and the form to answer. Renders nothing while an RFQ has no
 * questions and none can arrive (a draft, or one already awarded or cancelled).
 */
export default function RfqClarifications({ rfqId }: { rfqId: string }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await clarificationsAPI.listForStaff(rfqId);
      setData(res.data.data);
    } catch {
      // The RFQ itself loaded, so the page stays usable without this section.
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (rfqId) load();
  }, [rfqId]);

  if (loading || !data) return null;

  const clarifications: any[] = data.clarifications || [];
  if (clarifications.length === 0 && !data.canAnswer) return null;

  const saved = () => {
    setEditing(null);
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
          <MessageCircleQuestion className="h-4 w-4 text-primary" />
          Supplier questions ({clarifications.length})
        </h3>
        {data.unanswered > 0 && (
          <span className="px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-700">
            {data.unanswered} waiting for an answer
          </span>
        )}
      </div>

      {data.closedReason && clarifications.length > 0 && (
        <p className="mb-3 text-xs text-gray-500">{data.closedReason}.</p>
      )}

      {clarifications.length === 0 ? (
        <p className="text-sm text-gray-500">
          No supplier has asked a question on this RFQ. Questions asked by invited suppliers appear here to be
          answered.
        </p>
      ) : (
        <ul className="space-y-3">
          {clarifications.map((c) => (
            <li
              key={c._id}
              className={`border rounded-xl p-4 ${c.answered ? 'border-gray-100' : 'border-amber-200 bg-amber-50/40'}`}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold text-sm text-gray-900">{c.supplier?.companyName || 'Supplier'}</span>
                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                  {CLARIFICATION_TOPIC_LABELS[c.topic as ClarificationTopic] || c.topic}
                </span>
                {c.lineDescription && (
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600">Item: {c.lineDescription}</span>
                )}
                {!c.answered && (
                  <span className="px-2 py-0.5 rounded font-medium bg-amber-100 text-amber-700">
                    Waiting for an answer
                  </span>
                )}
                <span className="text-gray-400 sm:ml-auto">Asked {when(c.askedAt)}</span>
              </div>
              <p className="mt-2 text-sm text-gray-900 whitespace-pre-wrap">{c.question}</p>

              {c.answered && editing !== c._id && (
                <div className="mt-3 pl-3 border-l-2 border-emerald-300">
                  <p className="text-xs text-gray-500">
                    <span className="font-medium text-emerald-700">
                      Answered{c.answeredBy ? ` by ${c.answeredBy}` : ''} on {when(c.answeredAt)}
                    </span>
                    {' · '}
                    {c.shared
                      ? 'shared with every invited supplier'
                      : `sent only to ${c.supplier?.companyName || 'the supplier who asked'}`}
                  </p>
                  <p className="mt-1 text-sm text-gray-700 whitespace-pre-wrap">{c.answer}</p>
                  {data.canAnswer && (
                    <button
                      type="button"
                      onClick={() => setEditing(c._id)}
                      className="mt-2 text-xs font-medium text-primary hover:underline"
                    >
                      Correct this answer
                    </button>
                  )}
                </div>
              )}

              {data.canAnswer && (!c.answered || editing === c._id) && (
                <AnswerForm
                  rfqId={rfqId}
                  clarification={c}
                  onSaved={saved}
                  onCancel={c.answered ? () => setEditing(null) : undefined}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
