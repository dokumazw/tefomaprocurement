import http from './http';

/**
 * Requisitions flagged as lacking specification (API: /api/spec-flags).
 * A flag asks the requester for detail a supplier would need; it never holds
 * the requisition up.
 */
export const specFlagsAPI = {
  /** Every flag the user may see, one row each: status open (default), resolved or all. */
  list: (params?: { status?: 'open' | 'resolved' | 'all'; department?: string; from?: string; to?: string; page?: number; limit?: number }) =>
    http.get('/spec-flags', { params }),
  /** One requisition's flags, with what the user may do with each. */
  forRequisition: (requisitionId: string) => http.get(`/spec-flags/requisitions/${requisitionId}`),
  /** Department head, stores or procurement: ask the requester for more detail. */
  raise: (requisitionId: string, data: { reason: string; lineId?: string }) =>
    http.post(`/spec-flags/requisitions/${requisitionId}`, data),
  /** The requester: add the detail asked for, which closes the flag. */
  supply: (
    requisitionId: string,
    flagId: string,
    data: { specification?: string; equipment?: Record<string, string>; attachments?: any[]; note?: string }
  ) => http.put(`/spec-flags/requisitions/${requisitionId}/${flagId}/detail`, data),
  /** Whoever asked, or procurement: close a flag without more detail, saying why. */
  close: (requisitionId: string, flagId: string, data: { note: string }) =>
    http.put(`/spec-flags/requisitions/${requisitionId}/${flagId}/close`, data)
};
