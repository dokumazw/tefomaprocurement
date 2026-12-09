import type { Request, Response } from 'express';
import { listPendingHodApprovals } from '../../services/quotationHodApproval.service.js';

/**
 * Selected quotations (and split-award lines) waiting on the signed-in
 * department head's approval. The sidebar badge counts this same list.
 */
const getPendingQuotationApprovals = async (req: Request, res: Response): Promise<any> => {
  try {
    const data = await listPendingHodApprovals(req.user);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Get pending quotation approvals error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getPendingQuotationApprovals;
