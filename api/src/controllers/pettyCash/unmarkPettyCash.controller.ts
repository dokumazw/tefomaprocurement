import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { isPettyCashRoute, text, validatePettyCashUnmark } from '@fossil/shared';

import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { tellRequesterAndFinance } from '../../services/pettyCash.service.js';

/**
 * Procurement returns a petty cash requisition to the procurement route.
 *
 * Possible until the purchase is recorded. The requisition stays accepted, so
 * it can be sourced through an RFQ like any other.
 */
const unmarkPettyCash = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    if (refuseInvalid(res, validatePettyCashUnmark(req.body || {}))) return;
    const note = text(req.body?.reason);

    const requisition: any = mongoose.Types.ObjectId.isValid(id) ? await PurchaseRequisition.findById(id) : null;
    if (!requisition || requisition.isDeleted) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    if (!isPettyCashRoute(requisition)) {
      return res.status(400).json({
        success: false,
        message: 'This requisition is not being bought from petty cash'
      });
    }

    if (requisition.pettyCash?.recordedAt) {
      return res.status(400).json({
        success: false,
        message: 'The purchase has been recorded, so this requisition can no longer be returned to procurement'
      });
    }

    if (requisition.status !== 'accepted') {
      return res.status(400).json({
        success: false,
        message: `A requisition that is ${String(requisition.status).replace(/_/g, ' ')} cannot be returned to procurement`
      });
    }

    const previousReason = requisition.pettyCash?.reason;
    requisition.purchaseRoute = 'procurement';
    requisition.pettyCash = undefined;
    requisition.statusHistory = requisition.statusHistory || [];
    requisition.statusHistory.push({
      action: 'petty_cash_unmarked',
      by: req.user!._id,
      role: req.user!.role,
      comments: note || 'Returned to the procurement route'
    });
    await requisition.save();

    await createAuditLog({
      action: 'update',
      entity: 'PurchaseRequisition',
      entityId: requisition._id,
      user: req.user,
      description: `Returned requisition ${requisition.requisitionNumber} from petty cash to procurement`,
      previousData: { purchaseRoute: 'petty_cash', reason: previousReason },
      newData: { purchaseRoute: 'procurement', note: note || undefined },
      req
    });

    const because = note ? ` Note: ${note}` : '';
    await tellRequesterAndFinance(requisition, req.user, {
      type: 'requisition_updated',
      title: 'No longer a petty cash purchase',
      requesterMessage:
        `Your requisition ${requisition.requisitionNumber} will be sourced through procurement after all, ` +
        `not bought from petty cash.${because}`,
      financeMessage:
        `Requisition ${requisition.requisitionNumber} is no longer a petty cash purchase; ` +
        `procurement will source it.${because}`
    });

    res.status(200).json({
      success: true,
      message: 'Requisition returned to the procurement route',
      data: {
        _id: requisition._id,
        requisitionNumber: requisition.requisitionNumber,
        status: requisition.status,
        purchaseRoute: requisition.purchaseRoute,
        pettyCash: null
      }
    });
  } catch (error: any) {
    console.error('Unmark petty cash error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default unmarkPettyCash;
