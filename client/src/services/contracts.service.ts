import http from './http';

export interface ContractRegisterParams {
  state?: string;
  supplierId?: string;
  type?: string;
  search?: string;
  page?: number;
  limit?: number;
  /** Every match, for the CSV download. */
  all?: 1;
}

/** Supplier contracts: the register, one supplier's contracts, and the supplier's own. */
export const contractsAPI = {
  register: (params: ContractRegisterParams = {}) => http.get('/contracts', { params }),

  forSupplier: (supplierId: string) => http.get(`/contracts/supplier/${supplierId}`),
  create: (supplierId: string, data: Record<string, unknown>) => http.post(`/contracts/supplier/${supplierId}`, data),
  update: (supplierId: string, contractId: string, data: Record<string, unknown>) =>
    http.put(`/contracts/supplier/${supplierId}/${contractId}`, data),
  replaceDocument: (supplierId: string, contractId: string, data: { fileName: string; fileData: string; mimeType?: string }) =>
    http.put(`/contracts/supplier/${supplierId}/${contractId}/document`, data),
  terminate: (supplierId: string, contractId: string, data: { date: string; reason: string }) =>
    http.put(`/contracts/supplier/${supplierId}/${contractId}/terminate`, data),
  document: (supplierId: string, contractId: string) =>
    http.get(`/contracts/supplier/${supplierId}/${contractId}/document`, { responseType: 'blob' }),

  mine: () => http.get('/contracts/mine'),
  myDocument: (contractId: string) => http.get(`/contracts/mine/${contractId}/document`, { responseType: 'blob' })
};

export default contractsAPI;
