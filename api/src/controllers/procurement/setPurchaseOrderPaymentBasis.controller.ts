import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  PAYMENT_BASIS_EDITABLE_STATUSES,
  canEditPaymentBasis,
  normalisePaymentBasis,
  paymentBasisLabel,
  validatePaymentBasis
} from '@fossil/shared';

import { PurchaseOrder } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';

/**
 * Set or change whether an order is paid in cash or on credit, and for how
 * many days.
 *
 * Orders raised in bulk from line awards have no form to say it on, so
 * procurement says it here, on the order page. It stays open until the
 * supplier acknowledges the order. Approvals already given stand: this is a
 * fact about how the order is paid, not about what is bought or for how much.
 * Every change is written to the audit trail with the old and new values, and
 * the entry says so when approval had already started.
 */
const setPurchaseOrderPaymentBasis = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    const input = { paymentBasis: req.body?.paymentBasis, creditDays: req.body?.creditDays };
    if (refuseInvalid(res, validatePaymentBasis(input))) return;

    const po = mongoose.isValidObjectId(id)
      ? await PurchaseOrder.findById(id).select('poNumber status paymentBasis creditDays isDeleted')
      : null;
    if (!po || po.isDeleted) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }

    if (!canEditPaymentBasis(po.status)) {
      return res.status(400).json({
        success: false,
        message:
          po.status === 'cancelled'
            ? 'This purchase order was cancelled, so its payment basis cannot be changed.'
            : 'The supplier has acknowledged this purchase order, so its payment basis can no longer be changed.'
      });
    }

    const previous = { paymentBasis: po.paymentBasis ?? null, creditDays: po.creditDays ?? null };
    const wanted = normalisePaymentBasis(input);
    const next = { paymentBasis: wanted.paymentBasis ?? null, creditDays: wanted.creditDays ?? null };
    const summary = { _id: po._id, poNumber: po.poNumber, status: po.status, ...next };

    if (previous.paymentBasis === next.paymentBasis && previous.creditDays === next.creditDays) {
      return res.status(200).json({ success: true, message: 'Payment basis is already set to this', data: summary });
    }

    // Only these two fields are written, and only if the order is still in a
    // status that allows it, so an approval landing at the same moment is
    // neither overwritten nor undone.
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (next.paymentBasis) set.paymentBasis = next.paymentBasis;
    else unset.paymentBasis = '';
    if (next.creditDays !== null) set.creditDays = next.creditDays;
    else unset.creditDays = '';

    const updated = await PurchaseOrder.findOneAndUpdate(
      { _id: po._id, isDeleted: false, status: { $in: [...PAYMENT_BASIS_EDITABLE_STATUSES] } },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {})
      },
      { new: true, runValidators: true }
    ).select('poNumber status paymentBasis creditDays');

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'This purchase order has just moved on. Reload it and try again.'
      });
    }

    const approvalStarted = updated.status !== 'draft';
    const from = paymentBasisLabel(previous.paymentBasis, previous.creditDays);
    const to = paymentBasisLabel(next.paymentBasis, next.creditDays);
    await createAuditLog({
      action: 'update',
      entity: 'PurchaseOrder',
      entityId: updated._id,
      entityLabel: updated.poNumber,
      user: req.user,
      description:
        `Changed payment basis on PO ${updated.poNumber} from "${from}" to "${to}"` +
        (approvalStarted ? ` after approval had started (order status: ${updated.status})` : ''),
      previousData: previous,
      newData: next,
      status: updated.status,
      metadata: { approvalStarted, orderStatus: updated.status },
      req
    });

    res.status(200).json({
      success: true,
      message: `Payment basis set to ${to.toLowerCase()}`,
      data: {
        _id: updated._id,
        poNumber: updated.poNumber,
        status: updated.status,
        paymentBasis: updated.paymentBasis ?? null,
        creditDays: updated.creditDays ?? null
      }
    });
  } catch (error: any) {
    console.error('Set PO payment basis error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default setPurchaseOrderPaymentBasis;
