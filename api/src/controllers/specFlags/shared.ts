import mongoose from 'mongoose';
import type { Response } from 'express';
import { PurchaseRequisition } from '../../models/index.js';
import { canSeeSpecFlags } from '../../services/specFlag.service.js';

/**
 * Loading a requisition for the specification flag controllers.
 *
 * Someone who may not read the requisition is told it was not found, as the
 * requisition pages do, so its existence is not given away to another
 * department.
 */

export const REQUISITION_NOT_FOUND = 'Requisition not found';
export const FLAG_NOT_FOUND = 'That request for detail was not found on this requisition';

/** The requisition, when it exists and the user may read it; otherwise the response has been sent. */
export async function loadRequisitionFor(
  user: any,
  id: string,
  res: Response,
  options: { lean?: boolean; select?: string } = {}
): Promise<any | null> {
  if (!mongoose.isValidObjectId(id)) {
    res.status(404).json({ success: false, message: REQUISITION_NOT_FOUND });
    return null;
  }
  let query: any = PurchaseRequisition.findOne({ _id: id, isDeleted: false });
  if (options.select) query = query.select(options.select);
  const requisition: any = options.lean ? await query.lean() : await query;
  if (!requisition || !(await canSeeSpecFlags(user, requisition))) {
    res.status(404).json({ success: false, message: REQUISITION_NOT_FOUND });
    return null;
  }
  return requisition;
}

/** One of the requisition's flags by id, or undefined. */
export function findFlag(requisition: any, flagId: string): any | undefined {
  if (!mongoose.isValidObjectId(flagId)) return undefined;
  return (requisition.specFlags || []).find((flag: any) => String(flag._id) === String(flagId));
}
