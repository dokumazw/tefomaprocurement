import { useEffect, useState } from 'react';
import { TEXT_LIMITS, validateQuotationHodDecision } from '@fossil/shared';
import { CheckCircle, XCircle, Loader2, Award, Trophy } from 'lucide-react';
import { useToast } from './Toast';
import Modal, { ModalFooter } from './Modal';
import FieldError from './FieldError';
import TableSkeleton from './TableSkeleton';
import { useFormValidation } from '../lib/useFormValidation';
import { formatCurrency } from '../lib/constants';
import { quotationApprovalsAPI } from '../services/quotationApprovals.service';
import ResponsiveTable from './ResponsiveTable';

const TH = 'text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap';
const TD = 'py-2 px-3 border-b border-gray-100';

const money = (amount: any, currency?: string | null) =>
  typeof amount === 'number' ? formatCurrency(amount, currency || undefined) : '—';
const leadTime = (days: any) => (typeof days === 'number' ? `${days} ${days === 1 ? 'day' : 'days'}` : '—');

/**
 * The department head's queue of quotations procurement selected for their
 * department's requisitions. They approve the selection (the Head of
 * Procurement then authorizes it) or reject it with a reason, which sends it
 * back to procurement to select again.
 */
export default function QuotationHodQueue({ onDecided }: { onDecided?: () => void }) {
  const { showToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');

  const target = (item: any) =>
    item?.kind === 'lines' ? { lines: item.lines } : { quotationId: item?.quotationId };
  const form = useFormValidation(validateQuotationHodDecision, { decision, comments, ...target(open) });

  const load = async () => {
    try {
      setLoading(true);
      const res = await quotationApprovalsAPI.pending();
      setItems(res.data?.data || []);
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load quotations awaiting approval', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const review = async (item: any) => {
    setOpen(item);
    setDetail(null);
    setComments('');
    setDecision('approve');
    form.reset();
    try {
      setDetailLoading(true);
      const res = await quotationApprovalsAPI.detail(item.rfqId);
      setDetail(res.data?.data || null);
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load the selection', 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const decide = async (choice: 'approve' | 'reject') => {
    setDecision(choice);
    const body = { decision: choice, comments, ...target(open) };
    if (!form.check(body)) return;
    try {
      setBusy(true);
      const res = await quotationApprovalsAPI.decide(open.rfqId, { ...body, comments: comments.trim() || undefined });
      showToast(res.data?.message || (choice === 'approve' ? 'Selection approved' : 'Selection rejected'), 'success');
      setOpen(null);
      await load();
      onDecided?.();
    } catch (error: any) {
      if (!form.fromServer(error)) showToast(error.response?.data?.message || 'Failed to record your decision', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Nothing waiting: say nothing, so a head with only purchase orders sees the page as before.
  if (!loading && items.length === 0) return null;

  const waitingLines = open?.kind === 'lines'
    ? (detail?.lines || []).filter((l: any) => (open.lines || []).some((w: any) => w.rfqLineId === l.rfqLineId))
    : [];

  return (
    <div className="mb-8">
      <h2 className="text-base font-semibold text-gray-900 mb-1">Selected quotations awaiting your approval</h2>
      <p className="text-sm text-gray-500 mb-3">
        Procurement chose these suppliers for your department's requisitions. Approve so the Head of Procurement can
        authorize the award, or reject with a reason so procurement selects again.
      </p>
      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className={TH}>RFQ</th>
              <th className={TH}>Selected</th>
              <th className={TH}>Value</th>
              <th className={TH}>Justification</th>
              <th className={TH}>Selected by</th>
              <th className={TH}>Actions</th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={6} />
          ) : (
            <tbody>
              {items.map((item: any) => (
                <tr key={`${item.rfqId}-${item.kind}`} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className={TD}>
                    <span className="font-mono text-sm font-medium text-primary break-all">{item.rfqNumber}</span>
                    <p className="text-sm text-gray-500 truncate max-w-xs">{item.title}</p>
                    {item.requisitionNumber && (
                      <p className="text-xs text-gray-400">Requisition {item.requisitionNumber}{item.departmentName ? ` · ${item.departmentName}` : ''}</p>
                    )}
                  </td>
                  <td className={TD}>
                    {item.kind === 'quotation' ? (
                      <>
                        <p className="font-medium text-gray-900">{item.supplierName || 'Unknown supplier'}</p>
                        <p className="text-xs text-gray-500 font-mono">{item.quotationNumber}</p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium text-gray-900">{item.lineCount} {item.lineCount === 1 ? 'line' : 'lines'}</p>
                        <p className="text-xs text-gray-500">Split award</p>
                      </>
                    )}
                  </td>
                  <td className={TD}>
                    <span className="font-semibold text-gray-900">
                      {money(item.kind === 'quotation' ? item.totalAmount : item.linesTotal, item.currency)}
                    </span>
                  </td>
                  <td className={TD}>
                    <p className="text-sm text-gray-600 max-w-xs line-clamp-2">
                      {item.justification || (item.kind === 'lines' ? 'See each line' : '—')}
                    </p>
                  </td>
                  <td className={`${TD} text-sm text-gray-500`}>
                    <p className="text-gray-900">{item.selectedBy || '—'}</p>
                    {item.selectedAt && <p className="text-xs">{new Date(item.selectedAt).toLocaleDateString('en-ZA')}</p>}
                  </td>
                  <td className={TD}>
                    <button
                      onClick={() => review(item)}
                      className="px-2 py-1 text-xs border border-primary rounded bg-primary text-white hover:bg-primary-dark transition-colors"
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </ResponsiveTable>

      <Modal
        isOpen={Boolean(open)}
        onClose={() => !busy && setOpen(null)}
        title="Review selected quotation"
        subtitle={open ? `${open.rfqNumber} · ${open.title}` : undefined}
        size="xl"
      >
        {open && (
          <div className="space-y-6">
            {detailLoading || !detail ? (
              <div className="flex justify-center py-10">
                {detailLoading ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : <p className="text-sm text-gray-500">Could not load the selection.</p>}
              </div>
            ) : open.kind === 'quotation' ? (
              <>
                <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
                  <p className="text-sm font-medium text-blue-900 flex items-center gap-2">
                    <Award className="h-4 w-4" /> Procurement's selection: {open.supplierName || 'Unknown supplier'}
                  </p>
                  {detail.selection?.justification && (
                    <p className="mt-2 text-sm text-blue-900">"{detail.selection.justification}"</p>
                  )}
                  <p className="mt-2 text-xs text-blue-700">
                    Selected by {detail.selection?.selectedBy || 'procurement'}
                    {detail.selection?.selectedAt && ` on ${new Date(detail.selection.selectedAt).toLocaleDateString('en-ZA')}`}
                  </p>
                </div>

                <div>
                  <p className="text-sm text-gray-500 mb-2">All bids received</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr>
                          <th className={TH}>Rank</th>
                          <th className={TH}>Supplier</th>
                          <th className={TH}>Total</th>
                          <th className={TH}>Lead time</th>
                          <th className={TH}>Payment terms</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(detail.bids || [])
                          .slice()
                          .sort((a: any, b: any) => (a.rank ?? 99) - (b.rank ?? 99))
                          .map((bid: any) => (
                            <tr key={bid.quotationId} className={bid.selected ? 'bg-green-50' : 'odd:bg-white even:bg-primary/[0.035]'}>
                              <td className={TD}>
                                {bid.rank === 1 ? (
                                  <span className="inline-flex items-center gap-1 text-amber-700 font-medium"><Trophy className="h-3.5 w-3.5" /> 1</span>
                                ) : (bid.rank ?? '—')}
                              </td>
                              <td className={TD}>
                                <p className="font-medium text-gray-900">{bid.supplierName || 'Unknown supplier'}</p>
                                {bid.selected && <span className="text-xs font-medium text-green-700">Selected</span>}
                              </td>
                              <td className={`${TD} font-semibold`}>{money(bid.totalAmount, bid.currency)}</td>
                              <td className={TD}>{leadTime(bid.deliveryPeriod)}</td>
                              <td className={`${TD} text-gray-600`}>{bid.paymentTerms || '—'}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  {(detail.bids || []).some((b: any) => b.rank === null) && (
                    <p className="mt-2 text-xs text-gray-500">Bids in different currencies are not ranked against each other.</p>
                  )}
                </div>

                {(() => {
                  const selected = (detail.bids || []).find((b: any) => b.selected);
                  if (!selected?.lines?.length) return null;
                  return (
                    <div>
                      <p className="text-sm text-gray-500 mb-2">Selected quotation, line by line</p>
                      <div className="overflow-x-auto max-h-56 overflow-y-auto">
                        <table className="w-full text-sm border-collapse">
                          <thead className="sticky top-0">
                            <tr>
                              <th className={TH}>Item</th>
                              <th className={TH}>Qty</th>
                              <th className={TH}>Unit price</th>
                              <th className={TH}>Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.lines.map((line: any, i: number) => (
                              <tr key={i} className="odd:bg-white even:bg-primary/[0.035]">
                                <td className={TD}>
                                  {line.description}
                                  {line.isAlternative && (
                                    <p className="text-xs text-amber-700">Alternative offered{line.alternativeDescription ? `: ${line.alternativeDescription}` : ''}</p>
                                  )}
                                </td>
                                <td className={TD}>{line.quantity} {line.unit || ''}</td>
                                <td className={TD}>{money(line.unitPrice, selected.currency)}</td>
                                <td className={`${TD} font-medium`}>{money(line.totalPrice, selected.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="space-y-4">
                {waitingLines.map((line: any) => (
                  <div key={line.rfqLineId} className="rounded-xl border border-gray-200 p-4">
                    <p className="font-medium text-gray-900">{line.description}</p>
                    <p className="text-xs text-gray-500">
                      Qty {line.quantity} · selected {line.awardedSupplierName || 'supplier'} by {line.selectedBy || 'procurement'}
                    </p>
                    {line.justification && <p className="mt-1 text-sm text-gray-700">"{line.justification}"</p>}
                    <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse mt-2">
                      <thead>
                        <tr>
                          <th className={TH}>Rank</th>
                          <th className={TH}>Supplier</th>
                          <th className={TH}>Unit price</th>
                          <th className={TH}>Line total</th>
                          <th className={TH}>Lead time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {line.bids
                          .slice()
                          .sort((a: any, b: any) => (a.rank ?? 99) - (b.rank ?? 99))
                          .map((bid: any) => (
                            <tr key={bid.quotationId} className={bid.selected ? 'bg-green-50' : 'odd:bg-white even:bg-primary/[0.035]'}>
                              <td className={TD}>{bid.rank ?? '—'}</td>
                              <td className={TD}>
                                {bid.supplierName || 'Unknown supplier'}
                                {bid.selected && <span className="ml-2 text-xs font-medium text-green-700">Selected</span>}
                              </td>
                              <td className={TD}>{money(bid.unitPrice, bid.currency)}</td>
                              <td className={TD}>{money(bid.totalPrice, bid.currency)}</td>
                              <td className={TD}>{leadTime(bid.deliveryPeriod)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div ref={form.formRef}>
              <label htmlFor="quotation-hod-comments" className="block text-sm font-medium text-gray-700 mb-2">
                Comments (required to reject)
              </label>
              <textarea
                id="quotation-hod-comments"
                value={comments}
                onChange={(e: any) => setComments(e.target.value)}
                rows={3}
                maxLength={TEXT_LIMITS.long}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
                placeholder="Add your comments, or say why procurement should select again"
                {...form.invalid('comments')}
              />
              <FieldError message={form.errors.comments || form.errors.decision || form.errors.quotationId || form.errors.lines} />
            </div>

            <ModalFooter>
              <button
                onClick={() => setOpen(null)}
                disabled={busy}
                className="px-4 py-2 text-sm text-gray-700 font-medium hover:bg-gray-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => decide('reject')}
                disabled={busy || !detail}
                className="flex items-center gap-2 px-4 py-2 text-sm border border-red-200 text-red-700 font-medium rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                Reject
              </button>
              <button
                onClick={() => decide('approve')}
                disabled={busy || !detail}
                className="flex items-center gap-2 px-4 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                Approve
              </button>
            </ModalFooter>
          </div>
        )}
      </Modal>
    </div>
  );
}
