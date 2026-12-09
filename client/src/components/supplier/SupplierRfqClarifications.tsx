import React, { useEffect, useState } from 'react';
import { Loader2, MessageCircleQuestion, Plus } from 'lucide-react';
import {
  CLARIFICATION_TEXT_MAX_LENGTH,
  CLARIFICATION_TOPICS,
  CLARIFICATION_TOPIC_LABELS,
  validateClarificationQuestion,
  type ClarificationTopic
} from '@fossil/shared';
import { clarificationsAPI } from '../../services/clarifications.service';
import { useFormValidation } from '../../lib/useFormValidation';
import FieldError from '../FieldError';
import { useToast } from '../Toast';

const field =
  'w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-primary outline-none';

const when = (value?: string | null) => (value ? new Date(value).toLocaleString('en-ZA') : '');

/**
 * The questions section of the supplier's RFQ page: ask procurement about the
 * RFQ, and read the answers. A supplier sees their own questions and every
 * answer procurement shared with all invited suppliers; who asked those is
 * never shown.
 */
export default function SupplierRfqClarifications({ rfqId, className = '' }: { rfqId: string; className?: string }) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [topic, setTopic] = useState<string>('');
  const [rfqLineId, setRfqLineId] = useState('');
  const [question, setQuestion] = useState('');
  const form = useFormValidation(validateClarificationQuestion, { topic, rfqLineId, question });

  const load = async () => {
    try {
      const res = await clarificationsAPI.listForSupplier(rfqId);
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

  const closeForm = () => {
    setAsking(false);
    setTopic('');
    setRfqLineId('');
    setQuestion('');
    form.reset();
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.check()) return;
    try {
      setSending(true);
      const res = await clarificationsAPI.ask(rfqId, {
        topic,
        ...(rfqLineId ? { rfqLineId } : {}),
        question: question.trim()
      });
      showToast(res.data.message || 'Your question has been sent to procurement', 'success');
      closeForm();
      await load();
    } catch (error: any) {
      if (!form.fromServer(error)) {
        showToast(error.response?.data?.message || 'Could not send your question', 'error');
        // The RFQ may have closed while the form was open.
        load();
      }
    } finally {
      setSending(false);
    }
  };

  if (loading || !data) return null;

  const clarifications: any[] = data.clarifications || [];
  const lines: any[] = data.lines || [];

  return (
    <section className={`bg-white rounded-2xl shadow-sm border border-gray-100 p-5 ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
            <MessageCircleQuestion className="h-4 w-4 text-primary" />
            Questions and clarifications
          </h3>
          <p className="mt-1 text-xs text-gray-500">
            Ask procurement if anything about this RFQ is unclear. Answers that matter to every bidder are shown to
            all invited suppliers, without saying who asked.
          </p>
        </div>
        {data.canAsk && !asking && (
          <button
            type="button"
            onClick={() => setAsking(true)}
            className="shrink-0 px-3 py-2 text-sm font-medium border border-primary text-primary rounded-lg hover:bg-primary/5 transition-colors flex items-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            Ask a question
          </button>
        )}
      </div>

      {!data.canAsk && data.closedReason && (
        <p className="mt-3 text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
          {data.closedReason}.
        </p>
      )}

      {asking && data.canAsk && (
        <form
          ref={form.formRef}
          onSubmit={send}
          noValidate
          className="mt-4 p-4 bg-gray-50 border border-gray-100 rounded-xl space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="clarification-topic" className="block text-sm font-medium text-gray-700 mb-1">
                What is it about?
              </label>
              <select
                id="clarification-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className={`${field} bg-white`}
                {...form.invalid('topic')}
              >
                <option value="">Select a topic…</option>
                {CLARIFICATION_TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {CLARIFICATION_TOPIC_LABELS[t]}
                  </option>
                ))}
              </select>
              <FieldError message={form.errors.topic} />
            </div>
            <div>
              <label htmlFor="clarification-line" className="block text-sm font-medium text-gray-700 mb-1">
                Which item? <span className="font-normal text-gray-400">(optional)</span>
              </label>
              <select
                id="clarification-line"
                value={rfqLineId}
                onChange={(e) => setRfqLineId(e.target.value)}
                className={`${field} bg-white`}
                {...form.invalid('rfqLineId')}
              >
                <option value="">The RFQ as a whole</option>
                {lines.map((line, index) => (
                  <option key={line._id} value={line._id}>
                    {index + 1}. {line.description}
                  </option>
                ))}
              </select>
              <FieldError message={form.errors.rfqLineId} />
            </div>
          </div>
          <div>
            <label htmlFor="clarification-question" className="block text-sm font-medium text-gray-700 mb-1">
              Your question
            </label>
            <textarea
              id="clarification-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={3}
              maxLength={CLARIFICATION_TEXT_MAX_LENGTH}
              placeholder="What do you need to know before you can quote?"
              className={`${field} bg-white resize-y`}
              {...form.invalid('question')}
            />
            <FieldError message={form.errors.question} />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeForm}
              disabled={sending}
              className="px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sending}
              className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50 flex items-center gap-2"
            >
              {sending && <Loader2 className="h-4 w-4 animate-spin" />}
              Send question
            </button>
          </div>
        </form>
      )}

      {clarifications.length === 0 ? (
        <p className="mt-4 text-sm text-gray-500">No questions have been asked or answered on this RFQ yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {clarifications.map((c) => (
            <li key={c._id} className="border border-gray-100 rounded-xl p-4">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span
                  className={`px-2 py-0.5 rounded font-medium ${
                    c.mine ? 'bg-primary/10 text-primary' : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {c.mine ? 'Your question' : 'Asked by another supplier'}
                </span>
                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                  {CLARIFICATION_TOPIC_LABELS[c.topic as ClarificationTopic] || c.topic}
                </span>
                {c.lineDescription && (
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600">Item: {c.lineDescription}</span>
                )}
                {c.mine && !c.answered && (
                  <span className="px-2 py-0.5 rounded font-medium bg-amber-100 text-amber-700">
                    Waiting for an answer
                  </span>
                )}
                {c.askedAt && <span className="text-gray-400 sm:ml-auto">Asked {when(c.askedAt)}</span>}
              </div>
              <p className="mt-2 text-sm text-gray-900 whitespace-pre-wrap">{c.question}</p>
              {c.answered && (
                <div className="mt-3 pl-3 border-l-2 border-emerald-300">
                  <p className="text-xs font-medium text-emerald-700">
                    Procurement answered{c.answeredAt ? ` on ${when(c.answeredAt)}` : ''}
                    {c.mine && (
                      <span className="font-normal text-gray-500">
                        {' '}
                        · {c.shared ? 'shown to all invited suppliers' : 'sent only to you'}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-sm text-gray-700 whitespace-pre-wrap">{c.answer}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
