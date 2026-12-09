import { isProcurementHead } from '@fossil/shared';

type ReportUser = { role?: string; department?: string } | null | undefined;

export function canViewSupplierReports(user: ReportUser): boolean {
  if (!user?.role) return false;
  if (user.role === 'admin' || user.role === 'coo' || user.role === 'procurement_officer') {
    return true;
  }
  return isProcurementHead(user);
}

/**
 * Who reads the site expenditure report: Procurement, Finance, the COO and the
 * administrator for every department, and a department head for their own.
 */
export function canViewSiteExpenditure(user: ReportUser): boolean {
  if (!user?.role) return false;
  return ['admin', 'coo', 'finance', 'procurement_officer', 'department_head'].includes(user.role);
}
