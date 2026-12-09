import type { Request, RequestHandler } from 'express';
import { isProcurementHead } from '@fossil/shared';

import { supplierProfileIdFor } from '../../services/goodsReturn.service.js';

/**
 * Staff who may read rejected goods and their returns: stores, who record
 * them; procurement, who deal with the supplier; finance, who settle the
 * invoice against what was kept; the COO and administrators, who read
 * everything. A supplier reads only their own.
 */
const STAFF_READERS = ['stores_officer', 'procurement_officer', 'finance', 'coo', 'admin'];

export function isGoodsReturnStaffReader(user: any): boolean {
  return Boolean(user) && (STAFF_READERS.includes(user.role) || isProcurementHead(user));
}

export const allowGoodsReturnReaders: RequestHandler = (req, res, next) => {
  const user = req.user;
  if (user && (isGoodsReturnStaffReader(user) || user.role === 'supplier')) return next();
  return res.status(403).json({
    success: false,
    message: `Role '${user?.role}' is not authorized to access this route`
  });
};

/**
 * Whether the signed-in user may see this delivery's returns. A supplier sees
 * only their own deliveries; the caller answers 404 otherwise, so another
 * supplier cannot learn that the delivery exists.
 */
export async function mayReadDelivery(req: Request, delivery: any): Promise<boolean> {
  if (isGoodsReturnStaffReader(req.user)) return true;
  if (req.user?.role !== 'supplier') return false;
  const own = await supplierProfileIdFor(req.user);
  const supplierId = String(delivery?.supplier?._id ?? delivery?.supplier ?? '');
  return Boolean(own) && own === supplierId;
}
