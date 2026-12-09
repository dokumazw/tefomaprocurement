import http from './http';

/** Petty cash: sending a requisition to petty cash, recording the purchase, the register. */
export const pettyCashAPI = {
  /** The register. Filters: state, department, from, to, search; `export: 1` for every row. */
  getRegister: (params?: Record<string, unknown>) => http.get('/petty-cash', { params }),
  /** The unit's limit (USD, or null) and base currency. */
  getSettings: () => http.get('/petty-cash/settings'),
  /** One requisition's petty cash details, the unit's limit, and whether the estimate fits under it. */
  getDetails: (requisitionId: string) => http.get(`/petty-cash/requisitions/${requisitionId}`),
  mark: (requisitionId: string, data: { reason: string }) =>
    http.put(`/petty-cash/requisitions/${requisitionId}/mark`, data),
  unmark: (requisitionId: string, data: { reason?: string }) =>
    http.put(`/petty-cash/requisitions/${requisitionId}/unmark`, data),
  recordReceipt: (requisitionId: string, data: Record<string, unknown>) =>
    http.put(`/petty-cash/requisitions/${requisitionId}/receipt`, data),
  /** The receipt's photo or PDF, as a Blob. */
  getReceiptFile: (requisitionId: string) =>
    http.get(`/petty-cash/requisitions/${requisitionId}/receipt-file`, { responseType: 'blob' })
};

/** The API's message from a failed blob request (the body arrives as a Blob too). */
export async function blobErrorMessage(error: any, fallback: string): Promise<string> {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text())?.message || fallback;
    } catch {
      return fallback;
    }
  }
  return data?.message || fallback;
}

/** Opens a petty cash receipt in a new tab. The tab is opened first so the browser does not block it. */
export async function openPettyCashReceipt(requisitionId: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const res = await pettyCashAPI.getReceiptFile(requisitionId);
    const blob: Blob = res.data;
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab?.close();
    throw new Error(await blobErrorMessage(error, 'Could not open the receipt'));
  }
}
