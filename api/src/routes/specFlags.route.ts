import express from 'express';
import { adminReadOnly, authorize, protect } from '../middleware/index.js';
import specFlags from '../controllers/specFlags/index.js';

/**
 * Requisitions flagged as lacking specification: raising, resolving, listing.
 * Mounted at /api/spec-flags. Every route needs a signed-in user; each route names the
 * roles it allows.
 *
 * Who may do what on a given requisition (the head of its department, stores
 * and procurement ask; its requester answers; whoever asked, or procurement,
 * closes) is decided in the controllers, which know the requisition.
 */
const router = express.Router();

router.use(protect);
// Staff only: a supplier's question reaches here through procurement's clarifications.
router.use(authorize('end_user', 'department_head', 'stores_officer', 'procurement_officer', 'finance', 'coo', 'admin'));

router.get('/', specFlags.listSpecFlags);
router.get('/requisitions/:id', specFlags.getRequisitionSpecFlags);
router.post('/requisitions/:id', adminReadOnly, specFlags.flagRequisition);
router.put('/requisitions/:id/:flagId/detail', adminReadOnly, specFlags.supplySpecDetail);
router.put('/requisitions/:id/:flagId/close', adminReadOnly, specFlags.closeSpecFlag);

export default router;
