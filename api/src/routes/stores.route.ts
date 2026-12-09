import express from 'express';
import controllers from '../controllers/index.js';
import { protect, authorize, adminReadOnly } from '../middleware/index.js';

const { stores } = controllers;
const router = express.Router();

router.use(protect);

// Printable GRV — stores raise it, but procurement/finance need it for the 3-way match
router.get(
  '/deliveries/:id/print',
  authorize('stores_officer', 'admin', 'procurement_officer', 'finance'),
  stores.printGrv
);

// Printable stores issue note - the counterpart to the GRV. Department heads
// need it to evidence what their department collected.
router.get(
  '/requisitions/:id/issue-note',
  authorize('stores_officer', 'admin', 'department_head'),
  stores.printStoreIssueNote
);

// All remaining routes require stores_officer role. Admins may read them, but
// receiving, issuing and moving stock are the stores officer's to sign for.
router.use(authorize('stores_officer', 'admin'));
router.use(adminReadOnly);

// Deliveries / GRV
router.post('/deliveries', stores.receiveGoods);
router.get('/deliveries', stores.getDeliveries);
router.get('/pending-deliveries', stores.getPendingDeliveries);
router.put('/deliveries/:id/accept', stores.acceptDelivery);

// Inventory
router.get('/inventory', stores.getInventory);
router.post('/inventory', stores.addInventoryItem);
router.post('/inventory/bulk', stores.bulkImportInventory);
// A site's own reorder level and quantity, without touching what is on hand.
router.put('/inventory/:id', stores.updateInventoryLevels);
router.get('/inventory/:id/usage', stores.getInventoryUsage);
// Stores asks for its own shelf to be refilled; approved by its department head.
router.post('/restock', stores.createRestockRequisition);

// Stock Movements
router.get('/movements', stores.getMovements);

// Purchase requisitions — stores gate
router.get('/purchase-requisitions/pending', stores.getPendingPurchaseRequisitions);
// Already reviewed by stores, with where each has got to since (RFQ, POs).
router.get('/purchase-requisitions/reviewed', stores.getReviewedPurchaseRequisitions);
// Who a forwarded requisition can be sent to, when stores names one officer.
router.get('/procurement-officers', stores.getProcurementOfficers);
router.put('/purchase-requisitions/:id/auto-process', stores.autoProcessRequisition);
router.put('/purchase-requisitions/:id/issue-line', stores.issuePurchaseRequisitionLine);
router.put('/purchase-requisitions/:id/line-category', stores.setRequisitionLineCategory);
router.put('/purchase-requisitions/:id/fulfill', stores.fulfillRequisitionFromStock);
router.put('/purchase-requisitions/:id/forward', stores.forwardRequisitionToProcurement);

// Store Requisitions
router.get('/requisitions', stores.getStoreRequisitions);
router.put('/requisitions/:id/approve', stores.approveStoreRequisition);
router.put('/requisitions/:id/reject', stores.rejectStoreRequisition);
router.put('/requisitions/:id/issue', stores.issueStock);

// Stock transfers (HQ ↔ sites)
router.get('/sites', stores.getTransferSites);
router.post('/transfers', stores.createStockTransfer);
router.get('/transfers', stores.getStockTransfers);
router.put('/transfers/:id/approve', stores.approveStockTransfer);
router.put('/transfers/:id/ship', stores.shipStockTransfer);
router.put('/transfers/:id/receive', stores.receiveStockTransfer);

export default router;
