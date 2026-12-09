import type { Request, Response } from 'express';
import { canFlagRequisitionStatus, text, validateSpecFlag } from '@fossil/shared';
import { refuseInvalid } from '../../lib/validation.js';
import { flagSourceFor, raiseSpecFlag } from '../../services/specFlag.service.js';
import { loadRequisitionFor } from './shared.js';

/**
 * POST /api/spec-flags/requisitions/:id   { reason, lineId? }
 *
 * The head of the requisition's department, stores or procurement asks the
 * requester for detail a supplier would need. It holds nothing up: the
 * requisition carries on through approval and sourcing while it is open.
 */
const flagRequisition = async (req: Request, res: Response): Promise<any> => {
  try {
    if (refuseInvalid(res, validateSpecFlag(req.body))) return;

    const requisition = await loadRequisitionFor(req.user, req.params.id, res, {
      lean: true,
      select: 'requisitionNumber status department requestedBy items._id'
    });
    if (!requisition) return;

    const source = await flagSourceFor(req.user, requisition);
    if (!source) {
      return res.status(403).json({
        success: false,
        message: 'Only the head of its department, stores or procurement can ask for more detail on this requisition'
      });
    }

    if (!canFlagRequisitionStatus(requisition.status)) {
      return res.status(400).json({
        success: false,
        message: `This requisition is ${requisition.status}, so no more detail can be asked for`
      });
    }

    const lineId = text(req.body.lineId);
    if (lineId && !(requisition.items || []).some((line: any) => String(line._id) === lineId)) {
      return res.status(400).json({
        success: false,
        message: 'That item is not on this requisition',
        errors: { lineId: 'Choose the item again' }
      });
    }

    const flagId = await raiseSpecFlag({
      requisitionId: requisition._id,
      source,
      reason: text(req.body.reason),
      ...(lineId ? { lineId } : {}),
      raisedBy: req.user
    });
    if (!flagId) {
      return res.status(500).json({ success: false, message: 'The request for detail could not be saved. Try again.' });
    }

    res.status(201).json({
      success: true,
      message: 'The requester has been asked for more detail',
      data: { flagId }
    });
  } catch (error) {
    console.error('Flag requisition specification error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default flagRequisition;
