import type { Request, Response } from 'express';
import { validateRequisitionStoresForward } from '@fossil/shared';
import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { officerName, officerNamedIn } from '../../lib/officerAssignment.js';
import {
  linesStillOpen,
  missingCategoryMessage,
  notifyProcurementOfForward
} from '../../services/storesRequisitionProcess.service.js';

const forwardRequisitionToProcurement = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;
    const { notes, assignedOfficerId } = req.body;

    const requisition = await PurchaseRequisition.findById(id);
    if (!requisition || requisition.isDeleted) {
      return res.status(404).json({ success: false, message: 'Requisition not found' });
    }

    if (requisition.status !== 'stores_review') {
      return res.status(400).json({
        success: false,
        message: 'Requisition is not in stores review'
      });
    }

    // Every line still owed needs a category (`items.0.category`), and notes stay short.
    if (refuseInvalid(res, validateRequisitionStoresForward({ notes, assignedOfficerId, items: requisition.items }))) {
      return;
    }

    const missingCategory = missingCategoryMessage(linesStillOpen(requisition));
    if (missingCategory) {
      return res.status(400).json({ success: false, message: missingCategory });
    }

    // One officer when stores names one; every officer otherwise.
    const officer = await officerNamedIn(res, assignedOfficerId);
    if (officer === undefined) return;
    const assignedNote = officer ? ` — assigned to ${officerName(officer)}` : '';

    requisition.status = 'pending_acceptance';
    requisition.assignedOfficer = officer?._id;
    requisition.storesReviewedBy = req.user!._id;
    requisition.storesReviewedAt = new Date();
    requisition.storesReviewNotes = notes || 'Forwarded to procurement — stock unavailable';
    requisition.statusHistory.push({
      action: 'forwarded_to_procurement',
      by: req.user!._id,
      role: req.user!.role,
      comments: `${notes || 'Forwarded to procurement'}${assignedNote}`
    });

    await requisition.save();

    await createAuditLog({
      action: 'status_change',
      entity: 'PurchaseRequisition',
      entityId: requisition._id,
      user: req.user,
      description: `Forwarded PR ${requisition.requisitionNumber} to procurement${assignedNote}`,
      newData: { status: 'pending_acceptance', assignedOfficer: officer?._id || null },
      req
    });

    await notifyProcurementOfForward(requisition, req.user, officer);

    res.status(200).json({
      success: true,
      message: officer ? `Requisition forwarded to ${officerName(officer)}` : 'Requisition forwarded to procurement queue',
      data: requisition
    });
  } catch (error) {
    console.error('Forward to procurement error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default forwardRequisitionToProcurement;
