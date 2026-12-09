import http from './http';

export const adminAPI: any = {
  getUsers: (params?: any) => http.get('/admin/users', { params }),
  createUser: (data: any) => http.post('/admin/users', data),
  updateUser: (id: any, data: any) => http.put(`/admin/users/${id}`, data),
  deleteUser: (id: any) => http.delete(`/admin/users/${id}`),
  getDepartments: () => http.get('/admin/departments'),
  createDepartment: (data: any) => http.post('/admin/departments', data),
  getSites: (params?: any) => http.get('/admin/sites', { params }),
  createSite: (data: any) => http.post('/admin/sites', data),
  updateSite: (id: any, data: any) => http.put(`/admin/sites/${id}`, data),
  deleteSite: (id: any) => http.delete(`/admin/sites/${id}`),
  /** Upload a sheet of sites: new codes are added, existing ones brought up to date. */
  importSites: (sites: any[]) => http.post('/admin/sites/bulk', { sites }),
  getAuditLogs: (params?: any) => http.get('/admin/audit-logs', { params }),
  getAuditLogStats: (params?: any) => http.get('/admin/audit-logs/stats', { params }),
  getEvidencePack: (params?: { from?: string; to?: string }) => http.get('/admin/evidence-pack', { params }),
  // Read-only: currency, COO limit and branding are set by group operators.
  getSbuSettings: () => http.get('/admin/sbu-settings')
};
