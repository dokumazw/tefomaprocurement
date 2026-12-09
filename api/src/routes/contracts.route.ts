import express, { type RequestHandler } from 'express';
import { canManageContracts, canReadContracts } from '@fossil/shared';
import { authorize, protect } from '../middleware/index.js';
import contracts from '../controllers/contracts/index.js';

/**
 * Supplier contracts: the register, one supplier's contracts, their documents.
 * Mounted at /api/contracts. Every route needs a signed-in user; each route names the
 * roles it allows.
 */
const router = express.Router();

router.use(protect);

function refuse(res: Parameters<RequestHandler>[1], role?: string) {
  return res.status(403).json({ success: false, message: `Role '${role}' is not authorized to access this route` });
}

/** Procurement, the COO, finance and administrators. */
const contractReader: RequestHandler = (req, res, next) =>
  canReadContracts(req.user) ? next() : refuse(res, req.user?.role);

/**
 * Procurement officers and the Head of Procurement. Administrators read only,
 * as on every business record.
 */
const contractManager: RequestHandler = (req, res, next) =>
  canManageContracts(req.user) ? next() : refuse(res, req.user?.role);

// The supplier's own contracts, read only.
router.get('/mine', authorize('supplier'), contracts.getMyContracts);
router.get('/mine/:contractId/document', authorize('supplier'), contracts.getMyContractDocument);

// The register across suppliers.
router.get('/', contractReader, contracts.getContractRegister);

// One supplier's contracts.
router.get('/supplier/:supplierId', contractReader, contracts.getSupplierContracts);
router.get('/supplier/:supplierId/:contractId/document', contractReader, contracts.getContractDocument);
router.post('/supplier/:supplierId', contractManager, contracts.createContract);
router.put('/supplier/:supplierId/:contractId', contractManager, contracts.updateContract);
router.put('/supplier/:supplierId/:contractId/document', contractManager, contracts.replaceContractDocument);
router.put('/supplier/:supplierId/:contractId/terminate', contractManager, contracts.terminateContract);

export default router;
