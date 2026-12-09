import type { Request, Response } from 'express';
import { Quotation, User } from '../../models/index.js';
import { isRfqSealed } from '../../lib/rfqVisibility.js';
import {
  HodApprovalRefusal,
  loadRfqForHead,
  rfqHodSteps,
  summarizeHodSteps
} from '../../services/quotationHodApproval.service.js';

const idStr = (v: any): string => (v?._id ? v._id.toString() : v?.toString?.() ?? '');
const fullName = (u: any): string | null =>
  u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || null : null;

/**
 * Rank amounts cheapest first, within one currency only: a price in another
 * currency is not comparable, so it gets no rank. Returns rank by key.
 */
function rankByPrice(entries: Array<{ key: string; amount: number | null; currency: string }>): Map<string, number> {
  const ranks = new Map<string, number>();
  const currencies = new Set(entries.map((e) => e.currency));
  if (currencies.size !== 1) return ranks;
  const priced = entries.filter((e) => typeof e.amount === 'number').sort((a, b) => a.amount! - b.amount!);
  priced.forEach((e, i) => ranks.set(e.key, i + 1));
  return ranks;
}

/**
 * What the requesting department head needs to decide a selection: the
 * selected quotation and the competing bids, with supplier names, line prices,
 * totals and lead times, and procurement's justification.
 *
 * Deliberately trimmed. A department head never sees a supplier's bank
 * details, contacts, compliance files or line photos here: the quotation read
 * selects prices and terms only, and the supplier is populated with its name.
 */
const getQuotationApprovalDetail = async (req: Request, res: Response): Promise<any> => {
  try {
    const { rfq, context } = await loadRfqForHead(req.user, req.params.id);
    if (isRfqSealed(rfq)) {
      return res.status(403).json({
        success: false,
        message: 'Bids are sealed until the submission deadline passes or the RFQ is closed'
      });
    }

    const [quotes, steps] = await Promise.all([
      Quotation.find({ rfq: rfq._id, isDeleted: false, status: { $in: ['submitted', 'under_review', 'accepted'] } })
        .select(
          'quotationNumber supplier currency subtotal vatAmount totalAmount deliveryPeriod validUntil paymentTerms submittedAt ' +
            'items.rfqLineId items.description items.quantity items.unit items.unitPrice items.totalPrice items.brand items.isAlternative items.alternativeDescription'
        )
        .populate('supplier', 'companyName')
        .lean(),
      rfqHodSteps(rfq)
    ]);

    const lineKeys = [...steps.lines.keys()];
    const summaries = await summarizeHodSteps([steps.quotation, ...lineKeys.map((k) => steps.lines.get(k)!)]);
    const wholeStep = summaries[0];
    const lineStep = new Map(lineKeys.map((k, i) => [k, summaries[i + 1]]));

    const awardedLines = ((rfq.lineAwards || []) as any[]).filter((la) => la.status === 'awarded');
    const selectorIds = [
      rfq.hodSelection?.approvedBy,
      ...awardedLines.map((la) => la.hodSelection?.by)
    ].filter(Boolean).map(idStr);
    const selectors = selectorIds.length
      ? await User.find({ _id: { $in: selectorIds } }).select('firstName lastName').lean()
      : [];
    const nameById = new Map((selectors as any[]).map((u) => [idStr(u._id), fullName(u)]));

    const selectedId = idStr(rfq.hodSelection?.quotation);
    const totalRank = rankByPrice(
      (quotes as any[]).map((q) => ({ key: idStr(q._id), amount: q.totalAmount ?? null, currency: q.currency || 'USD' }))
    );

    const bids = (quotes as any[]).map((q) => ({
      quotationId: idStr(q._id),
      quotationNumber: q.quotationNumber,
      supplierName: q.supplier?.companyName ?? null,
      currency: q.currency,
      subtotal: q.subtotal,
      vatAmount: q.vatAmount,
      totalAmount: q.totalAmount,
      deliveryPeriod: q.deliveryPeriod ?? null,
      validUntil: q.validUntil ?? null,
      paymentTerms: q.paymentTerms ?? null,
      submittedAt: q.submittedAt ?? null,
      selected: idStr(q._id) === selectedId,
      rank: totalRank.get(idStr(q._id)) ?? null,
      lines: (q.items || []).map((it: any) => ({
        rfqLineId: it.rfqLineId ? idStr(it.rfqLineId) : null,
        description: it.description,
        quantity: it.quantity,
        unit: it.unit ?? null,
        unitPrice: it.unitPrice,
        totalPrice: it.totalPrice,
        brand: it.brand ?? null,
        isAlternative: Boolean(it.isAlternative),
        alternativeDescription: it.alternativeDescription ?? null
      }))
    }));

    // Per line of a split award: every bid on it, ranked by unit price, and the one selected.
    const lines = awardedLines.map((la) => {
      const key = idStr(la.rfqLineId);
      const lineBids = bids.flatMap((b) => {
        const match = b.lines.find(
          (l: any) => l.rfqLineId === key || (!l.rfqLineId && (l.description || '').trim().toLowerCase() === (la.description || '').trim().toLowerCase())
        );
        return match
          ? [{ quotationId: b.quotationId, supplierName: b.supplierName, currency: b.currency, unitPrice: match.unitPrice, totalPrice: match.totalPrice, deliveryPeriod: b.deliveryPeriod }]
          : [];
      });
      const ranks = rankByPrice(lineBids.map((b) => ({ key: b.quotationId, amount: b.unitPrice, currency: b.currency || 'USD' })));
      const awarded = idStr(la.awardedQuotation);
      return {
        rfqLineId: key,
        description: la.description,
        quantity: la.quantity,
        awardedQuotationId: awarded,
        awardedSupplierName: lineBids.find((b) => b.quotationId === awarded)?.supplierName ?? null,
        awardedUnitPrice: la.awardedUnitPrice ?? null,
        justification: la.hodSelection?.justification ?? null,
        selectedBy: nameById.get(idStr(la.hodSelection?.by)) ?? null,
        selectedAt: la.hodSelection?.at ?? null,
        authorized: Boolean(la.pmAuthorization?.by),
        deptHod: lineStep.get(key) ?? null,
        bids: lineBids.map((b) => ({ ...b, selected: b.quotationId === awarded, rank: ranks.get(b.quotationId) ?? null }))
      };
    });

    res.status(200).json({
      success: true,
      data: {
        rfq: {
          _id: rfq._id,
          rfqNumber: rfq.rfqNumber,
          title: rfq.title,
          status: rfq.status,
          splitAward: Boolean(rfq.splitAward),
          items: ((rfq.items || []) as any[]).map((it) => ({
            _id: it._id,
            description: it.description,
            quantity: it.quantity,
            unit: it.unit
          }))
        },
        requisition: { _id: context.requisitionId, requisitionNumber: context.requisitionNumber },
        departmentName: context.departmentName,
        selection: selectedId
          ? {
              quotationId: selectedId,
              justification: rfq.hodSelection?.justification ?? null,
              selectedBy: nameById.get(idStr(rfq.hodSelection?.approvedBy)) ?? null,
              selectedAt: rfq.hodSelection?.approvedAt ?? null,
              authorized: Boolean(rfq.pmAuthorization?.quotation),
              deptHod: wholeStep
            }
          : null,
        bids,
        lines
      }
    });
  } catch (error: any) {
    if (error instanceof HodApprovalRefusal) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get quotation approval detail error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getQuotationApprovalDetail;
