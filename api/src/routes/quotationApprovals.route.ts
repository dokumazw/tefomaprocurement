import express from 'express';
import { protect, authorize, authorizeProcurement } from '../middleware/index.js';
import quotationApprovals from '../controllers/quotationApprovals/index.js';

/**
 * The requesting department head's decision on a selected quotation.
 * Mounted at /api/quotation-approvals. Every route needs a signed-in user; each route names the
 * roles it allows.
 */
const router = express.Router();

router.use(protect);

// The department head's queue, what they decide on, and the decision itself.
// Each controller also checks the RFQ's requisition belongs to a department
// the user heads.
const hod = authorize('department_head');
router.get('/pending', hod, quotationApprovals.getPendingQuotationApprovals);
router.get('/rfqs/:id', hod, quotationApprovals.getQuotationApprovalDetail);
router.put('/rfqs/:id/decision', hod, quotationApprovals.decideQuotationApproval);

// Where the step stands, for the procurement screens.
router.get('/rfqs/:id/status', authorizeProcurement, quotationApprovals.getQuotationApprovalStatus);

export default router;
