import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { RFQ, SupplierProfile } from '../../models/index.js';
import {
  RFQ_NOT_INVITED,
  askingClosedReason,
  clarificationsForSupplier,
  rfqLines
} from './shared.js';

/**
 * The questions an invited supplier may see on an RFQ: their own, and the ones
 * procurement answered for every invited supplier (without who asked).
 */
const getSupplierClarifications = async (req: Request, res: Response): Promise<any> => {
  try {
    const { rfqId } = req.params;

    const profile = await SupplierProfile.findOne({ user: req.user!._id }).select('_id').lean();
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Supplier profile not found' });
    }

    if (!mongoose.isValidObjectId(rfqId)) {
      return res.status(404).json({ success: false, message: RFQ_NOT_INVITED });
    }

    const rfq: any = await RFQ.findOne({
      _id: rfqId,
      isDeleted: false,
      'invitedSuppliers.supplier': profile._id,
      // A draft has not been sent to anyone.
      status: { $ne: 'draft' }
    })
      .select('status submissionDeadline items._id items.description clarifications')
      .lean();

    if (!rfq) {
      return res.status(404).json({ success: false, message: RFQ_NOT_INVITED });
    }

    const closedReason = askingClosedReason(rfq);

    res.status(200).json({
      success: true,
      data: {
        canAsk: !closedReason,
        closedReason: closedReason || null,
        lines: rfqLines(rfq),
        clarifications: clarificationsForSupplier(rfq, profile._id)
      }
    });
  } catch (error: any) {
    console.error('Get supplier clarifications error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getSupplierClarifications;
