import http from './http';

export const storesAPI: any = {
  receiveGoods: (data: any) => http.post('/stores/deliveries', data),
  acceptDelivery: (id: any, data: any) => http.put(`/stores/deliveries/${id}/accept`, data),
  printGrv: (id: any) => http.get(`/stores/deliveries/${id}/print`, { responseType: 'blob' }),
  // Stores issue note: the document a collector signs for goods leaving.
  printIssueNote: (id: any) => http.get(`/stores/requisitions/${id}/issue-note`, { responseType: 'blob' }),
  getDeliveries: (params?: any) => http.get('/stores/deliveries', { params }),
  getInventory: (params?: any) => http.get('/stores/inventory', { params }),
  // A site's own reorder level and quantity; null clears it back to the item's.
  updateInventoryLevels: (id: any, data: { reorderLevel?: number | null; reorderQuantity?: number | null; location?: string }) =>
    http.put(`/stores/inventory/${id}`, data),
  getInventoryUsage: (id: any) => http.get(`/stores/inventory/${id}/usage`),
  // Stores asks for its own shelf to be refilled.
  createRestock: (data: { inventoryId: string; quantity: number; category: string; justification?: string }) =>
    http.post('/stores/restock', data),
  getStoreRequisitions: (params?: any) => http.get('/stores/requisitions', { params }),
  approveStoreRequisition: (id: any, data: any) => http.put(`/stores/requisitions/${id}/approve`, data),
  rejectStoreRequisition: (id: any, data: any) => http.put(`/stores/requisitions/${id}/reject`, data),
  issueStock: (id: any, data: any) => http.put(`/stores/requisitions/${id}/issue`, data),
  getTransfers: (params?: any) => http.get('/stores/transfers', { params }),
  createTransfer: (data: any) => http.post('/stores/transfers', data),
  approveTransfer: (id: any) => http.put(`/stores/transfers/${id}/approve`),
  shipTransfer: (id: any, data: any) => http.put(`/stores/transfers/${id}/ship`, data),
  receiveTransfer: (id: any, data: any) => http.put(`/stores/transfers/${id}/receive`, data),
  getTransferSites: () => http.get('/stores/sites'),
  getPendingPurchaseRequisitions: (params?: any) => http.get('/stores/purchase-requisitions/pending', { params }),
  getReviewedPurchaseRequisitions: (params?: any) => http.get('/stores/purchase-requisitions/reviewed', { params }),
  // The procurement officers a requisition leaving stores can be sent to.
  getProcurementOfficers: () => http.get('/stores/procurement-officers'),
  // `assignedOfficerId` sends what goes to procurement to that one officer; without it, to all of them.
  autoProcessPurchaseRequisition: (id: any, data?: { assignedOfficerId?: string }) =>
    http.put(`/stores/purchase-requisitions/${id}/auto-process`, data),
  issuePurchaseRequisitionLine: (id: any, data: any) =>
    http.put(`/stores/purchase-requisitions/${id}/issue-line`, data),
  setPurchaseRequisitionLineCategory: (id: any, data: { lineIndex: number; category: string }) =>
    http.put(`/stores/purchase-requisitions/${id}/line-category`, data),
  fulfillPurchaseRequisition: (id: any, data?: any) => http.put(`/stores/purchase-requisitions/${id}/fulfill`, data),
  forwardPurchaseRequisition: (id: any, data?: { notes?: string; assignedOfficerId?: string }) =>
    http.put(`/stores/purchase-requisitions/${id}/forward`, data)
};
