import express from 'express';
import type { RequestHandler } from 'express';
import pettyCash from '../controllers/pettyCash/index.js';
import { protect, authorizeProcurement, adminReadOnly } from '../middleware/index.js';
import { canReadPettyCashRegister } from '../services/pettyCash.service.js';

/**
 * Petty cash purchases: marking a requisition, recording its receipt, the register.
 * Mounted at /api/petty-cash. Every route needs a signed-in user; each route names the
 * roles it allows.
 */
const router = express.Router();

router.use(protect);

/** Staff only: a supplier has no part in a purchase made without one. */
const staffOnly: RequestHandler = (req, res, next) => {
  if (req.user?.role === 'supplier') {
    return res.status(403).json({
      success: false,
      message: `Role '${req.user.role}' is not authorized to access this route`
    });
  }
  next();
};

/** Procurement, finance, the COO and the administrator read the register. */
const canReadRegister: RequestHandler = (req, res, next) => {
  if (canReadPettyCashRegister(req.user)) return next();
  return res.status(403).json({
    success: false,
    message: `Role '${req.user?.role}' is not authorized to access the petty cash register`
  });
};

/** Procurement (officers and the Head of Procurement) works it; the administrator only reads. */
const procurementOnly: RequestHandler[] = [authorizeProcurement, adminReadOnly];

// The register, with its filters and totals.
router.get('/', canReadRegister, pettyCash.getPettyCashRegister);

// The unit's limit and currency, for the forms.
router.get('/settings', staffOnly, pettyCash.getPettyCashSettings);

// One requisition's petty cash details, and one purchase's receipt. The
// controllers limit them to the register's readers and to those who can see
// the requisition.
router.get('/requisitions/:id', staffOnly, pettyCash.getPettyCashDetails);
router.get('/requisitions/:id/receipt-file', staffOnly, pettyCash.getPettyCashReceiptFile);

// Send a requisition to petty cash, take it back, record the purchase.
router.put('/requisitions/:id/mark', ...procurementOnly, pettyCash.markForPettyCash);
router.put('/requisitions/:id/unmark', ...procurementOnly, pettyCash.unmarkPettyCash);
router.put('/requisitions/:id/receipt', ...procurementOnly, pettyCash.recordPettyCashReceipt);

export default router;
