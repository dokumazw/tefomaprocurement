import type { Request, Response } from 'express';
import { canFlagRequisitionStatus, lineHasSpecification } from '@fossil/shared';
import {
  flagSourceFor,
  peopleByFlagIds,
  specFlagView,
  specFlagViewer
} from '../../services/specFlag.service.js';
import { loadRequisitionFor } from './shared.js';

// The lines' names and what they carry, not their photos' contents.
const FIELDS =
  'requisitionNumber status department requestedBy specFlags ' +
  'items._id items.description items.item items.specification items.specifications items.equipment items.attachments.fileName';

/**
 * GET /api/spec-flags/requisitions/:id
 *
 * The requisition page's panel: every flag with who raised and closed it,
 * what this user may do with each, whether they may ask for more detail, and
 * the lines a flag can be about.
 */
const getRequisitionSpecFlags = async (req: Request, res: Response): Promise<any> => {
  try {
    const requisition = await loadRequisitionFor(req.user, req.params.id, res, { lean: true, select: FIELDS });
    if (!requisition) return;

    const flags: any[] = requisition.specFlags || [];
    const lines: any[] = requisition.items || [];
    const live = canFlagRequisitionStatus(requisition.status);
    const viewer = specFlagViewer(req.user, requisition);
    const [people, source] = await Promise.all([
      peopleByFlagIds(flags),
      live && req.user!.role !== 'admin' ? flagSourceFor(req.user, requisition) : Promise.resolve(null)
    ]);

    const views = flags
      .map((flag) => specFlagView(flag, { lines, people, live, viewer }))
      // Open first, then newest first.
      .sort((a: any, b: any) =>
        a.open === b.open ? new Date(b.raisedAt).getTime() - new Date(a.raisedAt).getTime() : a.open ? -1 : 1
      );

    res.status(200).json({
      success: true,
      data: {
        requisitionId: requisition._id,
        requisitionNumber: requisition.requisitionNumber,
        status: requisition.status,
        live,
        flags: views,
        openCount: views.filter((flag: any) => flag.open).length,
        // The capacity the user would ask in, or null when they may not ask.
        canFlag: Boolean(source),
        flagSource: source,
        isRequester: viewer.isRequester,
        lines: lines.map((line: any, index: number) => ({
          _id: line._id,
          number: index + 1,
          description: line.description,
          hasSpecification: lineHasSpecification(line),
          attachmentCount: (line.attachments || []).length
        }))
      }
    });
  } catch (error) {
    console.error('Get requisition specification flags error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getRequisitionSpecFlags;
