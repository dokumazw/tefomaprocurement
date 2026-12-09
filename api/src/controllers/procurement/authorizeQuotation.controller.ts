import type { Request, Response } from 'express';
import { RFQ, Quotation } from '../../models/index.js';
import { hasValidQuotationWaiver } from '../../services/quotationCompliance.service.js';
import { gateQuotationAuthorization } from '../../services/quotationHodApproval.service.js';
import { createAuditLog } from '../../middleware/index.js';
import { isProcurementHead } from '@fossil/shared';

/** Procurement Manager authorizes the quotation */
const authorizeQuotation = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    const { quotationId, comments } = req.body;

    // The Procurement Manager is the Head of Procurement. Officers select the
    // winner; a second person authorizes it, so no one awards on their own.
    if (!isProcurementHead(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Only the Head of Procurement can authorize a quotation'
      });
    }

    const rfq = await RFQ.findById(id);
    if (!rfq || rfq.isDeleted) {
      return res.status(404).json({ success: false, message: 'RFQ not found' });
    }

    // With an approved waiver, the PM may authorize directly and must name the
    // quotation (there is no selection to fall back on). Otherwise the
    // selection is required and drives which quotation can be authorized.
    const waived = hasValidQuotationWaiver(rfq);
    const qid = quotationId || rfq.hodSelection?.quotation;
    if (!qid) {
      return res.status(400).json({
        success: false,
        message: waived
          ? 'Select a quotation to authorize'
          : 'Select a quotation before PM authorization'
      });
    }

    if (!waived && (!rfq.hodSelection?.quotation || String(rfq.hodSelection.quotation) !== String(qid))) {
      return res.status(400).json({
        success: false,
        message: 'Can only authorize the selected quotation'
      });
    }

    if (rfq.hodSelection?.approvedBy && String(rfq.hodSelection.approvedBy) === String(req.user!._id)) {
      return res.status(403).json({
        success: false,
        message: 'You selected this quotation, so someone else must authorize it'
      });
    }

    // Under a waiver the quotation is named in the request rather than taken
    // from the selection, so it must be shown to belong to this RFQ.
    const quotation = await Quotation.findOne({ _id: qid, rfq: rfq._id, isDeleted: false });
    if (!quotation) {
      return res.status(404).json({ success: false, message: 'Quotation not found for this RFQ' });
    }

    // The requesting department's head approves the selection first (or no
    // approval applies, which the gate records for the save below). A waiver
    // does not skip it: the quotation must still be selected and approved.
    const gate = await gateQuotationAuthorization(rfq, quotation._id, req.user!._id);
    if (!gate.allowed) {
      return res.status(gate.status).json({ success: false, message: gate.message });
    }

    rfq.pmAuthorization = {
      quotation: quotation._id,
      authorizedBy: req.user!._id,
      authorizedAt: new Date()
    };
    await rfq.save();

    await createAuditLog({
      action: 'approve',
      entity: 'RFQ',
      entityId: rfq._id,
      user: req.user,
      entityLabel: rfq.rfqNumber,
      description: `PM authorized quotation for RFQ ${rfq.rfqNumber}`,
      newData: { quotationId: qid, comments, departmentHeadApproval: (rfq as any).deptHodApproval?.status ?? 'not_required' },
      req
    });

    res.status(200).json({
      success: true,
      message: 'Quotation authorized by Procurement Manager. Ready for acceptance.',
      data: rfq
    });
  } catch (error) {
    console.error('Authorize quotation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default authorizeQuotation;
