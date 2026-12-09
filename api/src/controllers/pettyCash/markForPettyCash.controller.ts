import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { PETTY_CASH_MARKABLE_STATUSES, formatCurrency, isPettyCashRoute, text, validatePettyCashMark } from '@fossil/shared';

import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { refuseIfAssignedElsewhere } from '../../lib/officerAssignment.js';
import {
  checkPettyCashLimit,
  describeAmount,
  hasSourcingStarted,
  pettyCashView,
  requisitionCurrency,
  requisitionEstimate,
  tellRequesterAndFinance
} from '../../services/pettyCash.service.js';

/**
 * Procurement sends a requisition to petty cash instead of sourcing it.
 *
 * Allowed once the requisition has reached procurement (pending acceptance or
 * accepted) and before anything is sourced for it. One still pending
 * acceptance is accepted by this, since buying it is taking it on.
 */
const markForPettyCash = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    if (refuseInvalid(res, validatePettyCashMark(req.body || {}))) return;
    const reason = text(req.body.reason);

    const requisition: any = mongoose.Types.ObjectId.isValid(id) ? await PurchaseRequisition.findById(id) : null;
    if (!requisition || requisition.isDeleted) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    if (isPettyCashRoute(requisition)) {
      return res.status(400).json({
        success: false,
        message: 'This requisition is already being bought from petty cash'
      });
    }

    if (!PETTY_CASH_MARKABLE_STATUSES.includes(requisition.status)) {
      return res.status(400).json({
        success: false,
        message:
          `A requisition that is ${String(requisition.status).replace(/_/g, ' ')} cannot be bought from petty cash. ` +
          'It must have reached procurement and not yet be sourced.'
      });
    }

    // Marking one still pending acceptance accepts it, so it is the assigned officer's to do.
    if (refuseIfAssignedElsewhere(res, requisition, req.user)) return;

    if (await hasSourcingStarted(requisition._id)) {
      return res.status(400).json({
        success: false,
        message: 'An RFQ or purchase order already exists for this requisition, so it stays on the procurement route'
      });
    }

    // The unit's limit, when it sets one, against what the requisition is expected to cost.
    const estimate = requisitionEstimate(requisition);
    const currency = requisitionCurrency(requisition);
    const limit = await checkPettyCashLimit(estimate, currency);
    if (!limit.allowed) {
      return res.status(400).json({
        success: false,
        message:
          `The estimate of ${describeAmount(estimate, currency, limit.amountUsd)} is above this unit's petty cash ` +
          `limit of ${formatCurrency(limit.limitUsd as number, 'USD')}. Source it through procurement instead.`,
        data: { limitUsd: limit.limitUsd, estimateUsd: limit.amountUsd }
      });
    }

    const previousStatus = requisition.status;
    requisition.purchaseRoute = 'petty_cash';
    requisition.pettyCash = { markedBy: req.user!._id, markedAt: new Date(), reason };
    if (previousStatus === 'pending_acceptance') {
      requisition.status = 'accepted';
      requisition.processedBy = req.user!._id;
    }
    requisition.statusHistory = requisition.statusHistory || [];
    requisition.statusHistory.push({
      action: 'petty_cash_marked',
      by: req.user!._id,
      role: req.user!.role,
      comments: reason
    });
    await requisition.save();

    await createAuditLog({
      action: 'update',
      entity: 'PurchaseRequisition',
      entityId: requisition._id,
      user: req.user,
      description: `Sent requisition ${requisition.requisitionNumber} to petty cash`,
      previousData: { status: previousStatus, purchaseRoute: 'procurement' },
      newData: { status: requisition.status, purchaseRoute: 'petty_cash', reason },
      req
    });

    await tellRequesterAndFinance(requisition, req.user, {
      type: 'petty_cash_marked',
      title: 'To be bought from petty cash',
      requesterMessage:
        `Your requisition ${requisition.requisitionNumber} will be bought from petty cash rather than ` +
        `through a purchase order. Reason: ${reason}`,
      financeMessage:
        `Requisition ${requisition.requisitionNumber} will be bought from petty cash` +
        `${estimate > 0 ? ` (estimate ${formatCurrency(estimate, currency)})` : ''}. Reason: ${reason}`,
      metadata: { estimate, currency }
    });

    res.status(200).json({
      success: true,
      message: limit.unconverted
        ? `Requisition sent to petty cash. No exchange rate is recorded for ${currency}, so the estimate was not checked against the limit.`
        : 'Requisition sent to petty cash',
      data: {
        _id: requisition._id,
        requisitionNumber: requisition.requisitionNumber,
        status: requisition.status,
        purchaseRoute: requisition.purchaseRoute,
        pettyCash: pettyCashView(requisition)
      }
    });
  } catch (error: any) {
    console.error('Mark for petty cash error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default markForPettyCash;
