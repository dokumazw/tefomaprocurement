import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { validateGoodsReturn } from '@fossil/shared';

import { Delivery } from '../../models/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { createAuditLog } from '../../middleware/index.js';
import {
  GoodsReturnError,
  goodsReturnRow,
  notifyGoodsReturned,
  recordGoodsReturn as saveGoodsReturn,
  returnableByLine
} from '../../services/goodsReturn.service.js';

/**
 * Stores records rejected goods leaving for the supplier: which lines and how
 * much of each, the day, how, and who took them. Rejected goods never entered
 * stock, so nothing in stock changes. The supplier and procurement are told.
 */
const recordGoodsReturn = async (req: Request, res: Response): Promise<any> => {
  try {
    // Shape first, before anything is read.
    if (refuseInvalid(res, validateGoodsReturn(req.body))) return;

    const { deliveryId } = req.params;
    if (!mongoose.isValidObjectId(deliveryId)) {
      return res.status(404).json({ success: false, message: 'Delivery not found' });
    }

    const delivery: any = await Delivery.findById(deliveryId);
    if (!delivery || delivery.isDeleted) {
      return res.status(404).json({ success: false, message: 'Delivery not found' });
    }
    if (delivery.status === 'pending') {
      return res.status(400).json({
        success: false,
        message: 'These goods have not been received yet, so nothing can go back.'
      });
    }

    const returnable = returnableByLine(delivery);
    if (Object.keys(returnable).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing was rejected on this voucher.' });
    }
    if (Object.values(returnable).every((left) => left <= 0)) {
      return res.status(400).json({
        success: false,
        message: 'Everything rejected on this voucher has already gone back.'
      });
    }

    // Now against the voucher: no line sends back more than is still on site,
    // and nothing goes back before it arrived.
    if (refuseInvalid(res, validateGoodsReturn(req.body, { returnable, receivedOn: delivery.deliveryDate }))) return;

    const { entry, balance } = await saveGoodsReturn(delivery, req.body, req.user);

    await createAuditLog({
      action: 'create',
      entity: 'Delivery',
      entityId: delivery._id,
      entityLabel: entry.returnNumber,
      user: req.user,
      description:
        `Recorded return ${entry.returnNumber} of rejected goods on GRV ${delivery.grvNumber || ''}: ` +
        (entry.items || []).map((line: any) => `${line.description || 'Item'} ${line.quantity}`).join(', '),
      newData: {
        returnNumber: entry.returnNumber,
        returnedAt: entry.returnedAt,
        method: entry.method,
        takenBy: entry.takenBy,
        items: (entry.items || []).map((line: any) => ({ description: line.description, quantity: line.quantity })),
        stillToReturn: balance.outstanding
      },
      req
    });

    await delivery.populate([
      { path: 'purchaseOrder', select: 'poNumber items._id items.unit' },
      { path: 'supplier', select: 'companyName' },
      { path: 'receivedAtSite', select: 'name code' },
      { path: 'returns.recordedBy', select: 'firstName lastName role' }
    ]);

    await notifyGoodsReturned(delivery, entry, balance, req.user);

    res.status(201).json({
      success: true,
      data: { delivery: goodsReturnRow(delivery.toObject()), returnId: entry._id, returnNumber: entry.returnNumber },
      message:
        `Return ${entry.returnNumber} recorded. ` +
        (balance.outstanding > 0
          ? `${balance.outstanding} still to go back.`
          : 'Everything rejected on this voucher has now gone back.')
    });
  } catch (error: any) {
    if (error instanceof GoodsReturnError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Record goods return error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default recordGoodsReturn;
