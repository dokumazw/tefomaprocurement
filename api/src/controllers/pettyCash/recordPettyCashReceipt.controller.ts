import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  dateKey,
  formatCurrency,
  hasPettyCashReceiptFile,
  isPettyCashRoute,
  text,
  validatePettyCashReceipt
} from '@fossil/shared';

import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { currentBaseCurrency } from '../../tenancy/sbuContext.js';
import {
  checkPettyCashLimit,
  describeAmount,
  pettyCashView,
  tellRequesterAndFinance
} from '../../services/pettyCash.service.js';

/**
 * Procurement records a petty cash purchase: who sold it, for how much, on
 * which receipt, when, and who went to buy it.
 *
 * That completes the requisition. Nothing is received into stores for a petty
 * cash purchase, so there is no goods received voucher.
 */
const recordPettyCashReceipt = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    if (refuseInvalid(res, validatePettyCashReceipt(body))) return;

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
        message: 'The purchase for this requisition has already been recorded'
      });
    }

    if (requisition.status !== 'accepted') {
      return res.status(400).json({
        success: false,
        message: `A requisition that is ${String(requisition.status).replace(/_/g, ' ')} cannot have a petty cash purchase recorded`
      });
    }

    const amount = Number(body.amount);
    const currency = (text(body.currency) || currentBaseCurrency()).toUpperCase();
    // The day as it was written, kept as that day wherever it is read back.
    const purchasedAt = new Date(`${dateKey(body.purchasedAt)}T00:00:00.000Z`);

    // The unit's limit, when it sets one, against what was actually paid.
    const limit = await checkPettyCashLimit(amount, currency, purchasedAt);
    if (!limit.allowed) {
      return res.status(400).json({
        success: false,
        message:
          `The amount paid, ${describeAmount(amount, currency, limit.amountUsd)}, is above this unit's petty cash ` +
          `limit of ${formatCurrency(limit.limitUsd as number, 'USD')}. Correct the amount, or return the ` +
          'requisition to the procurement route.',
        errors: { amount: `Above the petty cash limit of ${formatCurrency(limit.limitUsd as number, 'USD')}` },
        data: { limitUsd: limit.limitUsd, amountUsd: limit.amountUsd }
      });
    }

    const vendorName = text(body.vendorName);
    const receiptNumber = text(body.receiptNumber);
    const details = requisition.pettyCash || {};
    details.vendorName = vendorName;
    details.receiptNumber = receiptNumber;
    details.amount = amount;
    details.currency = currency;
    details.purchasedAt = purchasedAt;
    details.purchasedByName = text(body.purchasedByName);
    details.notes = text(body.notes) || undefined;
    details.recordedBy = req.user!._id;
    details.recordedAt = new Date();
    if (hasPettyCashReceiptFile(body.receipt)) {
      details.receipt = {
        fileName: text(body.receipt.fileName),
        fileData: String(body.receipt.fileData),
        mimeType: text(body.receipt.mimeType)
      };
    }
    requisition.pettyCash = details;

    requisition.status = 'completed';
    requisition.statusHistory = requisition.statusHistory || [];
    requisition.statusHistory.push({
      action: 'petty_cash_recorded',
      by: req.user!._id,
      role: req.user!.role,
      comments: `${vendorName} · ${formatCurrency(amount, currency)} · receipt ${receiptNumber}`
    });
    await requisition.save();

    await createAuditLog({
      action: 'status_change',
      entity: 'PurchaseRequisition',
      entityId: requisition._id,
      user: req.user,
      description: `Recorded petty cash purchase for requisition ${requisition.requisitionNumber}`,
      previousData: { status: 'accepted' },
      newData: {
        status: 'completed',
        vendorName,
        receiptNumber,
        amount,
        currency,
        purchasedAt,
        purchasedByName: details.purchasedByName,
        receiptAttached: Boolean(details.receipt?.fileName)
      },
      req
    });

    const paid = formatCurrency(amount, currency);
    await tellRequesterAndFinance(requisition, req.user, {
      type: 'petty_cash_recorded',
      title: 'Petty cash purchase recorded',
      requesterMessage:
        `Your requisition ${requisition.requisitionNumber} has been bought from petty cash ` +
        `(${vendorName}, ${paid}) and is now complete.`,
      financeMessage:
        `Petty cash purchase recorded for requisition ${requisition.requisitionNumber}: ${vendorName}, ${paid}, ` +
        `receipt ${receiptNumber}, bought by ${details.purchasedByName}.`,
      metadata: { amount, currency, receiptNumber }
    });

    res.status(200).json({
      success: true,
      message: limit.unconverted
        ? `Petty cash purchase recorded. No exchange rate is recorded for ${currency}, so the amount was not checked against the limit.`
        : 'Petty cash purchase recorded',
      data: {
        _id: requisition._id,
        requisitionNumber: requisition.requisitionNumber,
        status: requisition.status,
        purchaseRoute: requisition.purchaseRoute,
        pettyCash: pettyCashView(requisition)
      }
    });
  } catch (error: any) {
    console.error('Record petty cash receipt error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default recordPettyCashReceipt;
