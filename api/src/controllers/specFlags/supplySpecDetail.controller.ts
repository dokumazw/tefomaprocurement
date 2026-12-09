import type { Request, Response } from 'express';
import { canFlagRequisitionStatus, validateSpecDetail } from '@fossil/shared';
import { refuseInvalid } from '../../lib/validation.js';
import { supplySpecDetail } from '../../services/specFlag.service.js';
import { FLAG_NOT_FOUND, findFlag, loadRequisitionFor } from './shared.js';

/**
 * PUT /api/spec-flags/requisitions/:id/:flagId/detail
 *   { specification?, equipment?, attachments?, note? }
 *
 * The requester answers an open flag. This can only add to the flagged line
 * (specification text, equipment details, photos), or give a note when the
 * flag is about the whole request; nothing else on the requisition changes.
 */
const supplySpecDetailController = async (req: Request, res: Response): Promise<any> => {
  try {
    const requisition = await loadRequisitionFor(req.user, req.params.id, res);
    if (!requisition) return;

    if (String(requisition.requestedBy) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Only the person who raised the requisition can add its detail' });
    }

    const flag = findFlag(requisition, req.params.flagId);
    if (!flag) return res.status(404).json({ success: false, message: FLAG_NOT_FOUND });
    if (flag.resolvedAt) {
      return res.status(400).json({ success: false, message: 'This request for detail has already been closed' });
    }
    if (!canFlagRequisitionStatus(requisition.status)) {
      return res.status(400).json({
        success: false,
        message: `This requisition is ${requisition.status}, so its detail can no longer be changed`
      });
    }

    const line = flag.lineId ? (requisition.items as any).id(flag.lineId) : null;
    if (
      refuseInvalid(
        res,
        validateSpecDetail(req.body, {
          wholeRequest: !flag.lineId,
          existingAttachments: line?.attachments?.length || 0
        })
      )
    ) {
      return;
    }

    const result = await supplySpecDetail(requisition, flag, req.body, req);
    if (!result.ok) {
      return res.status(result.status || 400).json({ success: false, message: result.message, errors: result.errors });
    }

    res.status(200).json({
      success: true,
      message: result.message,
      data: { flagId: flag._id, specIncomplete: requisition.specIncomplete, rfq: result.rfq || null }
    });
  } catch (error) {
    console.error('Supply specification detail error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default supplySpecDetailController;
