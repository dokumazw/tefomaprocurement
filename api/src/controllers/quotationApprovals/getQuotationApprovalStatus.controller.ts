import type { Request, Response } from 'express';
import { RFQ } from '../../models/index.js';
import { canSeeBids } from '../../lib/rfqVisibility.js';
import { rfqHodSteps, summarizeHodSteps } from '../../services/quotationHodApproval.service.js';

const idStr = (v: any): string => (v?._id ? v._id.toString() : v?.toString?.() ?? '');

/**
 * Where the requesting department head's approval stands on an RFQ, for the
 * procurement screens: the whole-quotation selection and each awarded line,
 * with who decided and their comments.
 */
const getQuotationApprovalStatus = async (req: Request, res: Response): Promise<any> => {
  try {
    const id = String(req.params.id);
    const rfq: any = /^[a-f\d]{24}$/i.test(id)
      ? await RFQ.findById(id)
          .select('status submissionDeadline isDeleted purchaseRequisition hodSelection deptHodApproval pmAuthorization lineAwards')
          .lean()
      : null;
    if (!rfq || rfq.isDeleted) {
      return res.status(404).json({ success: false, message: 'RFQ not found' });
    }
    // Nothing can be selected while bids are sealed, so there is nothing to show.
    if (!canSeeBids(req.user, rfq)) {
      return res.status(200).json({ success: true, data: { quotation: null, lines: [] } });
    }

    const steps = await rfqHodSteps(rfq);
    const keys = [...steps.lines.keys()];
    const summaries = await summarizeHodSteps([steps.quotation, ...keys.map((k) => steps.lines.get(k)!)]);
    const awarded = new Set(((rfq.lineAwards || []) as any[]).filter((la) => la.status === 'awarded').map((la) => idStr(la.rfqLineId)));

    res.status(200).json({
      success: true,
      data: {
        quotation: summaries[0].state === 'none' ? null : summaries[0],
        lines: keys
          .map((k, i) => ({ rfqLineId: k, ...summaries[i + 1] }))
          .filter((l) => awarded.has(l.rfqLineId))
      }
    });
  } catch (error) {
    console.error('Get quotation approval status error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getQuotationApprovalStatus;
