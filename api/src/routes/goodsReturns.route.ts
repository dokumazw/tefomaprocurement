import express from 'express';
import { protect, authorize } from '../middleware/index.js';
import {
  allowGoodsReturnReaders,
  getDeliveryGoodsReturns,
  listGoodsReturns,
  printGoodsReturnNote,
  recordGoodsReturn
} from '../controllers/goodsReturns/index.js';

/**
 * Rejected goods going back to the supplier: recording a return, its note, the list.
 * Mounted at /api/goods-returns. Every route needs a signed-in user; each route names the
 * roles it allows.
 */
const router = express.Router();

router.use(protect);

// The register, for the deliveries screen and the reports. A supplier sees only their own.
router.get('/', allowGoodsReturnReaders, listGoodsReturns);

router.get('/deliveries/:deliveryId([0-9a-fA-F]{24})', allowGoodsReturnReaders, getDeliveryGoodsReturns);

// The Goods Return Note for one return.
router.get(
  '/deliveries/:deliveryId([0-9a-fA-F]{24})/returns/:returnId([0-9a-fA-F]{24})/note',
  allowGoodsReturnReaders,
  printGoodsReturnNote
);

// Only stores record a return: they release the goods. Administrators read only.
router.post('/deliveries/:deliveryId([0-9a-fA-F]{24})/returns', authorize('stores_officer'), recordGoodsReturn);

export default router;
