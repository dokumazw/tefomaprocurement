import http from './http';

/** Rejected goods going back to the supplier (/api/goods-returns). */
export const goodsReturnsAPI = {
  /** The register. Filters: from, to (YYYY-MM-DD), supplierId, state (outstanding, overdue, returned). A supplier gets only their own. */
  list: (params?: { from?: string; to?: string; supplierId?: string; state?: string }) =>
    http.get('/goods-returns', { params }),
  /** One voucher's rejected goods and its returns. */
  getForDelivery: (deliveryId: string) => http.get(`/goods-returns/deliveries/${deliveryId}`),
  /** Stores records goods going back. */
  record: (deliveryId: string, data: any) => http.post(`/goods-returns/deliveries/${deliveryId}/returns`, data),
  /** The Goods Return Note as a PDF. */
  printNote: (deliveryId: string, returnId: string) =>
    http.get(`/goods-returns/deliveries/${deliveryId}/returns/${returnId}/note`, { responseType: 'blob' })
};

/**
 * Opens a return's note in a new tab with the print dialog, or downloads it
 * when pop-ups are blocked. Throws with the API's message on failure.
 */
export async function openGoodsReturnNote(deliveryId: string, returnId: string, fileName = 'Goods-Return-Note'): Promise<void> {
  try {
    const res = await goodsReturnsAPI.printNote(deliveryId, returnId);
    const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    const win = window.open(url, '_blank');
    if (win) {
      win.addEventListener('load', () => win.print());
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = `${fileName}.pdf`;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error: any) {
    // Errors on a blob request arrive as a Blob, not parsed JSON.
    let message = 'Failed to open the goods return note';
    const payload = error?.response?.data;
    if (payload instanceof Blob) {
      try {
        message = JSON.parse(await payload.text())?.message || message;
      } catch {
        /* keep the default */
      }
    } else if (payload?.message) {
      message = payload.message;
    }
    throw new Error(message);
  }
}
