import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { RFQ } from '../../models/index.js';
import {
  RFQ_NOT_FOUND,
  answeringClosedReason,
  clarificationsForStaff
} from './shared.js';

/** Every supplier question on an RFQ, with who asked and the answer given. For procurement. */
const getStaffClarifications = async (req: Request, res: Response): Promise<any> => {
  try {
    const { rfqId } = req.params;

    if (!mongoose.isValidObjectId(rfqId)) {
      return res.status(404).json({ success: false, message: RFQ_NOT_FOUND });
    }

    const rfq: any = await RFQ.findOne({ _id: rfqId, isDeleted: false })
      .select('rfqNumber status items._id items.description clarifications')
      .populate('clarifications.supplier', 'companyName')
      .populate('clarifications.answeredBy', 'firstName lastName email')
      .lean();

    if (!rfq) {
      return res.status(404).json({ success: false, message: RFQ_NOT_FOUND });
    }

    const clarifications = clarificationsForStaff(rfq);
    const closedReason = answeringClosedReason(rfq);

    res.status(200).json({
      success: true,
      data: {
        // Admins may read; answering is procurement's.
        canAnswer: !closedReason && req.user!.role !== 'admin',
        closedReason: closedReason || null,
        unanswered: clarifications.filter((c: any) => !c.answered).length,
        clarifications
      }
    });
  } catch (error: any) {
    console.error('Get staff clarifications error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getStaffClarifications;
