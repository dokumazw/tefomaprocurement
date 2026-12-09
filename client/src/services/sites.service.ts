import http from './http';

export const sitesAPI: any = {
  list: () => http.get('/sites'),
  /** Every site in use, with the one a new request starts on. */
  options: () => http.get('/sites/options'),
  /** Expenditure for one site, or every site: { siteId?, from?, to? }, dates as YYYY-MM-DD. */
  expenditure: (params?: any) => http.get('/sites/expenditure', { params }),
  expenditurePdf: (params?: any) => http.get('/sites/expenditure/pdf', { params, responseType: 'blob' })
};
