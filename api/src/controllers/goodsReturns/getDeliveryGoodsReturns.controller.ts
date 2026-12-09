import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { Delivery } from '../../models/index.js';
import { goodsReturnRow, withReturnDetails } from '../../services/goodsReturn.service.js';
import { mayReadDelivery } from './access.js';

/** One voucher's rejected goods: what was rejected, each return so far, and what is still on site. */
const getDeliveryGoodsReturns = async (req: Request, res: Response): Promise<any> => {
  try {
    const { deliveryId } = req.params;
    if (!mongoose.isValidObjectId(deliveryId)) {
      return res.status(404).json({ success: false, message: 'Delivery not found' });
    }

    const delivery: any = await withReturnDetails(Delivery.findById(deliveryId)).lean();
    if (!delivery || delivery.isDeleted || !(await mayReadDelivery(req, delivery))) {
      return res.status(404).json({ success: false, message: 'Delivery not found' });
    }

    res.status(200).json({ success: true, data: goodsReturnRow(delivery) });
  } catch (error: any) {
    console.error('Get delivery goods returns error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getDeliveryGoodsReturns;
