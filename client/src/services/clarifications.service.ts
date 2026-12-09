import http from './http';

/**
 * Suppliers' questions on an RFQ and procurement's answers
 * (API: /api/clarifications).
 */
export const clarificationsAPI = {
  /** Supplier: their own questions and every answer shared with all invited suppliers. */
  listForSupplier: (rfqId: string) => http.get(`/clarifications/rfqs/${rfqId}`),
  /** Supplier: ask procurement a question on an RFQ they were invited to. */
  ask: (rfqId: string, data: { topic: string; rfqLineId?: string; question: string }) =>
    http.post(`/clarifications/rfqs/${rfqId}`, data),

  /** Procurement: every question on the RFQ, with who asked. */
  listForStaff: (rfqId: string) => http.get(`/clarifications/rfqs/${rfqId}/staff`),
  /** Procurement: answer a question, for every invited supplier or only the asker. */
  answer: (rfqId: string, clarificationId: string, data: { answer: string; shared: boolean }) =>
    http.put(`/clarifications/rfqs/${rfqId}/${clarificationId}/answer`, data),
  /** Procurement: the RFQs with questions still waiting for an answer. */
  unanswered: () => http.get('/clarifications/unanswered')
};
