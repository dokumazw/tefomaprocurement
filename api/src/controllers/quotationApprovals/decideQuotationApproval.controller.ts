import type { Request, Response } from 'express';
import { validateQuotationHodDecision } from '@fossil/shared';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import {
  HodApprovalRefusal,
  decideHodApproval,
  notifyHodDecision
} from '../../services/quotationHodApproval.service.js';

const fullName = (u: any): string | null =>
  u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || null : null;

/**
 * The requesting department head approves or rejects the quotation procurement
 * selected (or the suppliers selected for some lines of a split award).
 *
 * Approval lets the Head of Procurement authorize. Rejection needs a reason
 * and sends the selection back to procurement, who select again (the same
 * quotation or another), which asks the head afresh.
 */
const decideQuotationApproval = async (req: Request, res: Response): Promise<any> => {
  try {
    if (refuseInvalid(res, validateQuotationHodDecision(req.body))) return;
    const { decision, comments, quotationId, lines } = req.body;

    const result = await decideHodApproval(req.user, req.params.id, {
      decision,
      comments,
      quotationId,
      lines: Array.isArray(lines) && lines.length
        ? lines.map((l: any) => ({ rfqLineId: String(l.rfqLineId), quotationId: String(l.quotationId) }))
        : undefined
    });
    const { rfq, context, status, kind } = result;
    const approved = status === 'approved';
    const subject = kind === 'lines'
      ? `${result.lineIds.length} selected ${result.lineIds.length === 1 ? 'line' : 'lines'}`
      : 'the selected quotation';

    await createAuditLog({
      action: approved ? 'approve' : 'reject',
      entity: 'RFQ',
      entityId: rfq._id,
      entityLabel: rfq.rfqNumber,
      user: req.user,
      description: `Head of ${context.departmentName} ${approved ? 'approved' : 'rejected'} ${subject} for RFQ ${rfq.rfqNumber}`,
      newData: {
        departmentHeadApproval: status,
        quotationId: result.quotationId,
        rfqLineIds: result.lineIds.length ? result.lineIds : undefined,
        comments: comments || undefined
      },
      req
    });

    await notifyHodDecision({
      rfq,
      decision: status,
      deciderId: req.user!._id,
      deciderName: fullName(req.user),
      selectorIds: result.selectorIds,
      quotationId: result.quotationId,
      departmentName: context.departmentName,
      comments: comments ? String(comments).trim() : null,
      lineCount: kind === 'lines' ? result.lineIds.length : undefined
    });

    res.status(200).json({
      success: true,
      message: approved
        ? `You approved ${subject}. The Head of Procurement can now authorize it.`
        : `You rejected ${subject}. Procurement has been told to select again.`,
      data: { rfqId: rfq._id, kind, status, quotationId: result.quotationId, rfqLineIds: result.lineIds }
    });
  } catch (error: any) {
    if (error instanceof HodApprovalRefusal) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Decide quotation approval error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default decideQuotationApproval;
