import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { PurchaseRequisition } from '../../models/index.js';
import { buildDepartmentFilter } from '../../lib/departmentScope.js';
import {
  canReadPettyCashRegister,
  checkPettyCashLimit,
  pettyCashView,
  requisitionCurrency,
  requisitionEstimate
} from '../../services/pettyCash.service.js';
import { getPettyCashLimitUsd } from '../../services/sbuSettings.service.js';
import { currentBaseCurrency } from '../../tenancy/sbuContext.js';

/**
 * One requisition's petty cash details for the requisition page: who sent it
 * to petty cash and why, and the purchase once recorded, with names rather
 * than ids. Also the unit's limit and whether the estimate fits under it, so
 * procurement sees before they mark it.
 *
 * The same people who can see the requisition can read this.
 */
const getPettyCashDetails = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    const scope: any = { _id: id, isDeleted: { $ne: true } };
    if (!canReadPettyCashRegister(req.user)) {
      if (req.user!.role === 'end_user') {
        scope.requestedBy = req.user!._id;
      } else {
        Object.assign(scope, await buildDepartmentFilter(req.user));
      }
    }

    const requisition: any = await PurchaseRequisition.findOne(scope)
      .select(
        'requisitionNumber status currency purchaseRoute items.estimatedTotalPrice items.estimatedUnitPrice items.quantity ' +
          'pettyCash.markedBy pettyCash.markedAt pettyCash.reason pettyCash.vendorName pettyCash.receiptNumber ' +
          'pettyCash.amount pettyCash.currency pettyCash.purchasedAt pettyCash.purchasedByName ' +
          'pettyCash.receipt.fileName pettyCash.receipt.mimeType pettyCash.recordedBy pettyCash.recordedAt pettyCash.notes'
      )
      .populate({ path: 'pettyCash.markedBy', select: 'firstName lastName', options: { lean: true } })
      .populate({ path: 'pettyCash.recordedBy', select: 'firstName lastName', options: { lean: true } })
      .lean();
    if (!requisition) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    const estimate = requisitionEstimate(requisition);
    const estimateCurrency = requisitionCurrency(requisition);
    const [limitUsd, limit] = await Promise.all([
      getPettyCashLimitUsd(),
      checkPettyCashLimit(estimate, estimateCurrency)
    ]);

    res.status(200).json({
      success: true,
      data: {
        purchaseRoute: requisition.purchaseRoute || 'procurement',
        pettyCash: pettyCashView(requisition),
        estimate,
        estimateCurrency,
        estimateUsd: limit.amountUsd,
        withinLimit: limit.allowed,
        limitUsd,
        baseCurrency: currentBaseCurrency()
      }
    });
  } catch (error: any) {
    console.error('Get petty cash details error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getPettyCashDetails;
