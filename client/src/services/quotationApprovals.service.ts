import http from './http';

/**
 * The requesting department head's approval of the quotation procurement
 * selected (API: /api/quotation-approvals).
 */
export const quotationApprovalsAPI = {
  /** Department head: selections waiting on their approval. The Approvals badge counts this list. */
  pending: () => http.get('/quotation-approvals/pending'),
  /** Department head: the selection and the competing bids, trimmed to what they need to decide. */
  detail: (rfqId: string) => http.get(`/quotation-approvals/rfqs/${rfqId}`),
  /** Department head: approve or reject. Name the quotation decided, or the lines with their quotations. */
  decide: (
    rfqId: string,
    data: {
      decision: 'approve' | 'reject';
      comments?: string;
      quotationId?: string;
      lines?: Array<{ rfqLineId: string; quotationId: string }>;
    }
  ) => http.put(`/quotation-approvals/rfqs/${rfqId}/decision`, data),
  /** Procurement: where the department head's step stands on an RFQ. */
  status: (rfqId: string) => http.get(`/quotation-approvals/rfqs/${rfqId}/status`)
};
