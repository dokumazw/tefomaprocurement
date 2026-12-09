import type { Request, Response } from 'express';
import { PurchaseRequisition } from '../../models/index.js';
import { getRfqSourcingProgress } from '../../services/rfqProgress.service.js';
import { buildDepartmentFilter } from '../../lib/departmentScope.js';
import { requisitionOrderProgress } from '../../lib/requisitionLinks.js';
import { describeApprovalDeadline } from '../../services/approvalDeadline.service.js';

// The requisition page reads the RFQ's number, title and deadline; where
// sourcing stands comes from `sourcing` below.
const DETAIL_POPULATE = [
  { path: 'department', select: 'name code', options: { lean: true } },
  // The site the request is raised for; older requests have only `site`.
  { path: 'forSite', select: 'code name', options: { lean: true } },
  { path: 'site', select: 'code name', options: { lean: true } },
  { path: 'requestedBy', select: 'firstName lastName email', options: { lean: true } },
  { path: 'hodApprovedBy', select: 'firstName lastName', options: { lean: true } },
  { path: 'storesReviewedBy', select: 'firstName lastName', options: { lean: true } },
  { path: 'processedBy', select: 'firstName lastName', options: { lean: true } },
  // The officer stores sent it to, when it named one.
  { path: 'assignedOfficer', select: 'firstName lastName', options: { lean: true } },
  { path: 'rfq', select: 'rfqNumber title submissionDeadline', options: { lean: true } }
];

const getRequisitionById = async (req: Request, res: Response): Promise<any> => {
  try {
    const { id } = req.params;

    // The department scope also bounds the store requisitions checked for
    // collection, so it is resolved once; end users need it only for that,
    // so theirs runs alongside the requisition lookup.
    const departmentScope = buildDepartmentFilter(req.user);
    departmentScope.catch(() => undefined); // awaited below; never left unhandled

    const scope: any = { _id: id, isDeleted: false };
    if (req.user!.role === 'end_user') {
      scope.requestedBy = req.user!._id;
    } else {
      Object.assign(scope, await departmentScope);
    }

    const requisition: any = await PurchaseRequisition.findOne(scope).lean();

    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found'
      });
    }

    // The people and RFQ it references, where sourcing stands, and the PO
    // with its delivery state are independent, so they are fetched together.
    const rfqId = requisition.rfq;
    const populated = PurchaseRequisition.populate(requisition, DETAIL_POPULATE);
    const [, sourcing, order] = await Promise.all([
      populated,
      // Where sourcing stands, so the requester can follow it without access
      // to the RFQ itself.
      rfqId ? getRfqSourcingProgress(rfqId, req.user) : Promise.resolve(null),
      requisitionOrderProgress(
        requisition,
        rfqId,
        populated.then(() => Boolean(requisition.rfq)),
        departmentScope
      )
    ]);

    if (requisition.rfq) {
      (requisition.rfq as any).sourcing = sourcing;
    }

    if (order) {
      requisition.purchaseOrder = order.purchaseOrder;
      requisition.itemsDeliveredToStores = order.itemsDeliveredToStores;
      requisition.itemsCollected = order.itemsCollected;
      requisition.storeRequisitions = order.storeRequisitions;
    }

    // When it will be cancelled if the department head does not decide; null unless it waits on them.
    requisition.approvalDeadlineInfo = await describeApprovalDeadline(requisition);

    res.status(200).json({
      success: true,
      data: requisition
    });
  } catch (error) {
    console.error('Get requisition by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

export default getRequisitionById;
