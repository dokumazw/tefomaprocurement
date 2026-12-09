import type { Response } from 'express';

import { User } from '../models/index.js';

/**
 * Stores may send a requisition to one procurement officer instead of to all
 * of them. While it awaits acceptance it is then that officer's alone: other
 * officers neither see it in their queue nor can act on it. The Head of
 * Procurement and admins oversee the whole queue, so they still see it, and
 * the Head can take it up if the officer is away.
 *
 * Once accepted it is worked like any other requisition; the assignment only
 * decides who accepts it.
 */

const OFFICER_FIELDS = '_id firstName lastName';

/** The active procurement officers stores can choose from, by name. */
export function listProcurementOfficers(): Promise<any[]> {
  return User.find({ role: 'procurement_officer', status: 'active', isDeleted: false })
    .select(OFFICER_FIELDS)
    .sort({ firstName: 1, lastName: 1 })
    .lean();
}

/** The officer with this id, or null when there is none who can take work. */
export function findProcurementOfficer(id: unknown): Promise<any | null> {
  return User.findOne({ _id: id, role: 'procurement_officer', status: 'active', isDeleted: false })
    .select(OFFICER_FIELDS)
    .lean();
}

/**
 * The officer a request names in `assignedOfficerId`: null when it names none
 * (the requisition goes to every officer). When the one named cannot take
 * work, the request is refused and `undefined` comes back, so the caller stops:
 *
 *   const officer = await officerNamedIn(res, req.body.assignedOfficerId);
 *   if (officer === undefined) return;
 */
export async function officerNamedIn(res: Response, assignedOfficerId: unknown): Promise<any | null | undefined> {
  if (assignedOfficerId === undefined || assignedOfficerId === null || assignedOfficerId === '') return null;
  const officer = await findProcurementOfficer(assignedOfficerId);
  if (officer) return officer;
  const message = 'That procurement officer is no longer active. Choose another, or send it to all officers.';
  res.status(400).json({ success: false, message, errors: { assignedOfficerId: message } });
  return undefined;
}

export const officerName = (officer: any): string => `${officer.firstName} ${officer.lastName}`.trim();

const idOf = (value: any): string => String(value?._id || value || '');

/** True when the requisition was sent to one officer and this user is a different one. */
export function assignedToAnotherOfficer(requisition: any, user: any): boolean {
  if (user?.role !== 'procurement_officer') return false;
  const assigned = idOf(requisition?.assignedOfficer);
  return Boolean(assigned) && assigned !== idOf(user);
}

/**
 * Refuses an officer acting on a requisition that awaits another officer's
 * acceptance. Returns true when it refused, so a controller can stop.
 */
export function refuseIfAssignedElsewhere(res: Response, requisition: any, user: any): boolean {
  if (requisition?.status !== 'pending_acceptance' || !assignedToAnotherOfficer(requisition, user)) return false;
  res.status(403).json({
    success: false,
    message: 'This requisition was assigned to another procurement officer'
  });
  return true;
}

/**
 * A query condition that leaves out requisitions awaiting another officer's
 * acceptance. Empty for everyone but officers. `$nin` with null also skips
 * requisitions that have no assignment, so those stay in every queue.
 */
export function notAwaitingAnotherOfficer(user: any): Record<string, any> {
  if (user?.role !== 'procurement_officer') return {};
  return { $nor: [{ status: 'pending_acceptance', assignedOfficer: { $nin: [null, user._id] } }] };
}
