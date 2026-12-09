import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircleQuestion } from 'lucide-react';
import { clarificationsAPI } from '../services/clarifications.service';
import { DATA_CHANGED_EVENT } from '../services/http';

type WaitingRfq = { _id: string; rfqNumber: string; title?: string; unanswered: number };

type Unanswered = {
  /** Questions waiting, across every RFQ that can still be answered. */
  total: number;
  /** RFQ id to the number of its questions waiting. */
  byRfq: Record<string, number>;
  /** Those RFQs, longest-waiting first. */
  rfqs: WaitingRfq[];
};

const NONE: Unanswered = { total: 0, byRfq: {}, rfqs: [] };

/**
 * Which RFQs have supplier questions waiting for procurement's answer. Loaded
 * once for the whole list rather than per row, and again after any save.
 */
export function useUnansweredClarifications(): Unanswered {
  const [state, setState] = useState<Unanswered>(NONE);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const res = await clarificationsAPI.unanswered();
        if (live) setState({ ...NONE, ...(res.data.data || {}) });
      } catch {
        // A marker, not the list: the page works without it.
        if (live) setState(NONE);
      }
    };
    load();
    window.addEventListener(DATA_CHANGED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(DATA_CHANGED_EVENT, load);
    };
  }, []);

  return state;
}

/** The marker on an RFQ's row. Renders nothing when no question is waiting. */
export default function RfqQuestionsBadge({ count, className = '' }: { count?: number; className?: string }) {
  if (!count) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-700 whitespace-nowrap ${className}`}
      title="Supplier questions waiting for an answer"
    >
      <MessageCircleQuestion className="h-3 w-3" />
      {count} {count === 1 ? 'question' : 'questions'} to answer
    </span>
  );
}

/**
 * A line above the RFQ list naming every RFQ with questions waiting, so one on
 * a later page of the list is not missed. Renders nothing when none is waiting.
 */
export function UnansweredQuestionsNotice({ rfqs }: { rfqs: WaitingRfq[] }) {
  if (!rfqs.length) return null;
  const shown = rfqs.slice(0, 8);
  const more = rfqs.length - shown.length;
  return (
    <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 flex flex-wrap items-center gap-x-2 gap-y-1">
      <MessageCircleQuestion className="h-4 w-4 shrink-0 text-amber-600" />
      <span className="font-medium">Supplier questions waiting for an answer:</span>
      {shown.map((rfq) => (
        <Link
          key={rfq._id}
          to={`/app/rfqs/${rfq._id}`}
          className="underline decoration-amber-400 hover:text-amber-900"
          title={rfq.title}
        >
          {rfq.rfqNumber} ({rfq.unanswered})
        </Link>
      ))}
      {more > 0 && <span className="text-amber-700">and {more} more</span>}
    </div>
  );
}
