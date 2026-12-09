import receiveGoods from './receiveGoods.controller.js';
import getDeliveries from './getDeliveries.controller.js';
import getPendingDeliveries from './getPendingDeliveries.controller.js';
import getInventory from './getInventory.controller.js';
import getMovements from './getMovements.controller.js';
import issueStock from './issueStock.controller.js';
import acceptDelivery from './acceptDelivery.controller.js';
import printGrv from './printGrv.controller.js';
import printStoreIssueNote from './printStoreIssueNote.controller.js';
import getStoreRequisitions from './getStoreRequisitions.controller.js';
import approveStoreRequisition from './approveStoreRequisition.controller.js';
import rejectStoreRequisition from './rejectStoreRequisition.controller.js';
import createStockTransfer from './createStockTransfer.controller.js';
import getStockTransfers from './getStockTransfers.controller.js';
import approveStockTransfer from './approveStockTransfer.controller.js';
import shipStockTransfer from './shipStockTransfer.controller.js';
import receiveStockTransfer from './receiveStockTransfer.controller.js';
import getPendingPurchaseRequisitions from './getPendingPurchaseRequisitions.controller.js';
import getReviewedPurchaseRequisitions from './getReviewedPurchaseRequisitions.controller.js';
import fulfillRequisitionFromStock from './fulfillRequisitionFromStock.controller.js';
import forwardRequisitionToProcurement from './forwardRequisitionToProcurement.controller.js';
import autoProcessRequisition from './autoProcessRequisition.controller.js';
import issuePurchaseRequisitionLine from './issuePurchaseRequisitionLine.controller.js';
import setRequisitionLineCategory from './setRequisitionLineCategory.controller.js';
import addInventoryItem from './addInventoryItem.controller.js';
import bulkImportInventory from './bulkImportInventory.controller.js';
import getTransferSites from './getTransferSites.controller.js';
import updateInventoryLevels from './updateInventoryLevels.controller.js';
import getInventoryUsage from './getInventoryUsage.controller.js';
import createRestockRequisition from './createRestockRequisition.controller.js';
import getProcurementOfficers from './getProcurementOfficers.controller.js';

export default {
  receiveGoods,
  getDeliveries,
  getPendingDeliveries,
  getInventory,
  getMovements,
  issueStock,
  acceptDelivery,
  printGrv,
  printStoreIssueNote,
  getStoreRequisitions,
  approveStoreRequisition,
  rejectStoreRequisition,
  createStockTransfer,
  getStockTransfers,
  approveStockTransfer,
  shipStockTransfer,
  receiveStockTransfer,
  getPendingPurchaseRequisitions,
  getReviewedPurchaseRequisitions,
  fulfillRequisitionFromStock,
  forwardRequisitionToProcurement,
  autoProcessRequisition,
  issuePurchaseRequisitionLine,
  setRequisitionLineCategory,
  addInventoryItem,
  bulkImportInventory,
  getTransferSites,
  updateInventoryLevels,
  getInventoryUsage,
  createRestockRequisition,
  getProcurementOfficers
};
