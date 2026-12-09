import express from 'express';
import { adminReadOnly, authorize, authorizeProcurement, protect } from '../middleware/index.js';
import askClarification from '../controllers/clarifications/askClarification.controller.js';
import answerClarification from '../controllers/clarifications/answerClarification.controller.js';
import getStaffClarifications from '../controllers/clarifications/getStaffClarifications.controller.js';
import getSupplierClarifications from '../controllers/clarifications/getSupplierClarifications.controller.js';
import getUnansweredClarifications from '../controllers/clarifications/getUnansweredClarifications.controller.js';

/**
 * Suppliers' questions on an RFQ and procurement's answers.
 * Mounted at /api/clarifications. Every route needs a signed-in user; each route names the
 * roles it allows.
 */
const router = express.Router();

router.use(protect);

// Procurement: which RFQs have questions waiting. Before the /rfqs routes only
// for reading order; the paths do not overlap.
router.get('/unanswered', authorizeProcurement, getUnansweredClarifications);

// Procurement (officers, the Head of Procurement; admins read only): every
// question on an RFQ with who asked, and the answer.
router.get('/rfqs/:rfqId/staff', authorizeProcurement, getStaffClarifications);
router.put(
  '/rfqs/:rfqId/:clarificationId/answer',
  authorizeProcurement,
  adminReadOnly,
  answerClarification
);

// The invited supplier: their own questions plus every shared answer, and
// asking a new one. The controllers check the invitation.
router.get('/rfqs/:rfqId', authorize('supplier'), getSupplierClarifications);
router.post('/rfqs/:rfqId', authorize('supplier'), askClarification);

export default router;
