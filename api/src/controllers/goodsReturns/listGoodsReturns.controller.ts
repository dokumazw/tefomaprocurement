import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { GOODS_RETURN_STATES, dateKey, type GoodsReturnState } from '@fossil/shared';

import { listGoodsReturns as readRegister, supplierProfileIdFor } from '../../services/goodsReturn.service.js';

/**
 * The returns register: vouchers with rejected goods, with what was rejected,
 * what has gone back and what is still on site, per delivery and per supplier.
 *
 * Filters, all optional: `from` and `to` (YYYY-MM-DD, the delivery date, in
 * Zimbabwe time), `supplierId`, and `state` (outstanding, overdue, returned;
 * outstanding includes overdue). A supplier is always shown only their own.
 */
const listGoodsReturns = async (req: Request, res: Response): Promise<any> => {
  try {
    const { from, to, supplierId, state } = req.query as Record<string, string | undefined>;

    const fromKey = from ? dateKey(from) : null;
    const toKey = to ? dateKey(to) : null;
    if ((from && !fromKey) || (to && !toKey)) {
      return res.status(400).json({ success: false, message: 'Give dates as YYYY-MM-DD' });
    }
    if (fromKey && toKey && fromKey > toKey) {
      return res.status(400).json({ success: false, message: 'The start date must be on or before the end date' });
    }
    if (state && !(GOODS_RETURN_STATES as readonly string[]).includes(state)) {
      return res.status(400).json({ success: false, message: `State must be one of ${GOODS_RETURN_STATES.join(', ')}` });
    }
    if (supplierId && !mongoose.isValidObjectId(supplierId)) {
      return res.status(400).json({ success: false, message: 'Choose a supplier' });
    }

    let supplier = supplierId || null;
    if (req.user!.role === 'supplier') {
      supplier = await supplierProfileIdFor(req.user);
      if (!supplier) {
        return res.status(200).json({
          success: true,
          data: {
            filters: { from: fromKey, to: toKey, supplierId: null, state: state || null },
            totals: { deliveries: 0, outstandingDeliveries: 0, overdueDeliveries: 0, rejected: 0, returned: 0, outstanding: 0 },
            suppliers: [],
            deliveries: []
          }
        });
      }
    }

    const register = await readRegister({
      from: fromKey,
      to: toKey,
      supplierId: supplier,
      state: (state as GoodsReturnState) || null
    });

    res.status(200).json({
      success: true,
      data: { filters: { from: fromKey, to: toKey, supplierId: supplier, state: state || null }, ...register }
    });
  } catch (error: any) {
    console.error('List goods returns error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default listGoodsReturns;
