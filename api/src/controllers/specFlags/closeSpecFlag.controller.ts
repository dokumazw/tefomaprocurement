import type { Request, Response } from 'express';
import { text, validateSpecFlagClosure } from '@fossil/shared';
import { refuseInvalid } from '../../lib/validation.js';
import { closeSpecFlag, isProcurementUser } from '../../services/specFlag.service.js';
import { FLAG_NOT_FOUND, findFlag, loadRequisitionFor } from './shared.js';

/**
 * PUT /api/spec-flags/requisitions/:id/:flagId/close   { note }
 *
 * Whoever asked, or procurement, says no more detail is needed and why. The
 * system's own flags and a supplier's question have nobody to close them
 * except procurement.
 */
const closeSpecFlagController = async (req: Request, res: Response): Promise<any> => {
  try {
    if (refuseInvalid(res, validateSpecFlagClosure(req.body))) return;

    const requisition = await loadRequisitionFor(req.user, req.params.id, res);
    if (!requisition) return;

    const flag = findFlag(requisition, req.params.flagId);
    if (!flag) return res.status(404).json({ success: false, message: FLAG_NOT_FOUND });
    if (flag.resolvedAt) {
      return res.status(400).json({ success: false, message: 'This request for detail has already been closed' });
    }

    const raisedIt = !!flag.raisedBy && String(flag.raisedBy) === String(req.user!._id);
    if (!raisedIt && !isProcurementUser(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Only the person who asked, or procurement, can close this request for detail'
      });
    }

    const result = await closeSpecFlag(requisition, flag, text(req.body.note), req);
    res.status(200).json({
      success: true,
      message: result.message,
      data: { flagId: flag._id, specIncomplete: requisition.specIncomplete }
    });
  } catch (error) {
    console.error('Close specification flag error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default closeSpecFlagController;
