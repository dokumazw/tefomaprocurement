import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import {
  SPEC_FLAG_CLOSED_REQUISITION_STATUSES,
  canFlagRequisitionStatus,
  dateKey,
  isProcurementHead,
  text,
  validateSpecFlagList
} from '@fossil/shared';
import { PurchaseRequisition } from '../../models/index.js';
import { resolveUserDepartmentIds } from '../../lib/departmentScope.js';
import { refuseInvalid } from '../../lib/validation.js';
import { peopleByFlagIds, specFlagView, specFlagViewer } from '../../services/specFlag.service.js';

/** Roles that see every department's requisitions, as on their requisition lists and reports. */
const SEES_ALL = ['procurement_officer', 'finance', 'coo', 'admin', 'stores_officer'];

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight at the start of a YYYY-MM-DD day in Zimbabwe (UTC+2, no daylight saving). */
const startOfZimbabweDay = (key: string): Date => new Date(`${key}T00:00:00+02:00`);

const toObjectId = (id: string) => new mongoose.Types.ObjectId(id);

/**
 * GET /api/spec-flags?status=open|resolved|all&department=&from=&to=&page=&limit=
 *
 * Every flag, one row each, newest first, scoped as the requisition lists
 * are: a requester sees their own requisitions' flags, a department head
 * their departments', and procurement, stores, finance, the COO and admins
 * every department's. `from` and `to` are days in Zimbabwe time and bound
 * when the flag was raised. Open flags on finished requisitions (cancelled,
 * rejected, fulfilled, completed) are not listed as open: nobody will act on
 * them.
 */
const listSpecFlags = async (req: Request, res: Response): Promise<any> => {
  try {
    const query = req.query as Record<string, any>;
    if (refuseInvalid(res, validateSpecFlagList(query))) return;

    const user = req.user!;
    const status = text(query.status) || 'open';
    const pageNum = Math.max(parseInt(String(query.page), 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(String(query.limit), 10) || 20, 1), 100);

    // Which requisitions: the user's scope first, then the department asked for.
    const match: any = { isDeleted: false, 'specFlags.0': { $exists: true } };
    let departments: string[] | null = null;
    if (user.role === 'end_user') {
      match.requestedBy = toObjectId(String(user._id));
    } else if (user.role === 'department_head' && !isProcurementHead(user)) {
      departments = await resolveUserDepartmentIds(user);
    } else if (!SEES_ALL.includes(user.role) && !isProcurementHead(user)) {
      // A role with no requisitions of its own to see.
      departments = [];
    }
    const department = text(query.department);
    if (department) departments = departments ? departments.filter((id) => id === department) : [department];
    if (departments) match.department = { $in: departments.map(toObjectId) };
    if (status === 'open') {
      match.specIncomplete = true;
      match.status = { $nin: SPEC_FLAG_CLOSED_REQUISITION_STATUSES };
    }

    // Which flags on them.
    const flagMatch: any = {};
    if (status === 'open') flagMatch['specFlags.resolvedAt'] = null;
    if (status === 'resolved') flagMatch['specFlags.resolvedAt'] = { $ne: null };
    const from = dateKey(query.from);
    const to = dateKey(query.to);
    if (from || to) {
      flagMatch['specFlags.raisedAt'] = {
        ...(from ? { $gte: startOfZimbabweDay(from) } : {}),
        ...(to ? { $lt: new Date(startOfZimbabweDay(to).getTime() + DAY_MS) } : {})
      };
    }

    const [result] = await PurchaseRequisition.aggregate([
      { $match: match },
      {
        $project: {
          requisitionNumber: 1,
          title: 1,
          status: 1,
          department: 1,
          requestedBy: 1,
          'items._id': 1,
          'items.description': 1,
          specFlags: 1
        }
      },
      { $unwind: '$specFlags' },
      { $match: flagMatch },
      { $sort: { 'specFlags.raisedAt': -1, _id: 1 } },
      {
        $facet: {
          rows: [{ $skip: (pageNum - 1) * limitNum }, { $limit: limitNum }],
          total: [{ $count: 'n' }]
        }
      }
    ]);

    const rows: any[] = result?.rows || [];
    const total: number = result?.total?.[0]?.n || 0;

    const [people] = await Promise.all([
      peopleByFlagIds(rows.map((row) => row.specFlags)),
      PurchaseRequisition.populate(rows, [
        { path: 'department', select: 'name code', options: { lean: true } },
        { path: 'requestedBy', select: 'firstName lastName', options: { lean: true } }
      ])
    ]);

    const data = rows.map((row) => {
      const live = canFlagRequisitionStatus(row.status);
      return {
        ...specFlagView(row.specFlags, {
          lines: row.items || [],
          people,
          live,
          viewer: specFlagViewer(user, row)
        }),
        requisition: {
          _id: row._id,
          requisitionNumber: row.requisitionNumber,
          title: row.title,
          status: row.status,
          department: row.department ? { _id: row.department._id, name: row.department.name, code: row.department.code } : null,
          requestedBy: row.requestedBy
            ? { _id: row.requestedBy._id, firstName: row.requestedBy.firstName, lastName: row.requestedBy.lastName }
            : null
        }
      };
    });

    res.status(200).json({
      success: true,
      data,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) || 1 }
    });
  } catch (error) {
    console.error('List specification flags error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default listSpecFlags;
