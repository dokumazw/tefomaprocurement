import type { Request, Response } from 'express';
import mongoose from 'mongoose';

import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { buildDepartmentFilter } from '../../lib/departmentScope.js';
import { canReadPettyCashRegister, sendPettyCashReceipt } from '../../services/pettyCash.service.js';

/**
 * The receipt photo or PDF of one petty cash purchase.
 *
 * Requisition reads never carry the file (it can run to megabytes), so
 * whoever opens it fetches it here. Open to everyone who reads the register,
 * and to the people who can already see the requisition itself: its requester
 * and their department.
 */
const getPettyCashReceiptFile = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    const scope: any = { _id: id, isDeleted: { $ne: true }, purchaseRoute: 'petty_cash' };
    if (!canReadPettyCashRegister(req.user)) {
      if (req.user!.role === 'end_user') {
        scope.requestedBy = req.user!._id;
      } else {
        Object.assign(scope, await buildDepartmentFilter(req.user));
      }
    }

    const requisition: any = await PurchaseRequisition.findOne(scope)
      .select('requisitionNumber pettyCash.receipt.fileName pettyCash.receipt.mimeType +pettyCash.receipt.fileData')
      .lean();
    if (!requisition) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    if (requisition.pettyCash?.receipt?.fileData) {
      await createAuditLog({
        action: 'view',
        entity: 'PurchaseRequisition',
        entityId: requisition._id,
        user: req.user,
        description: `Opened the petty cash receipt of requisition ${requisition.requisitionNumber}`,
        req
      });
    }

    sendPettyCashReceipt(res, requisition.pettyCash?.receipt);
  } catch (error: any) {
    console.error('Get petty cash receipt file error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getPettyCashReceiptFile;
