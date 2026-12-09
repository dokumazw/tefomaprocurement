import type { Request, Response } from 'express';
import { Site } from '../../models/index.js';
import { userSiteId } from '../../lib/siteScope.js';

/**
 * The sites a request can be raised for: every site in use, for any member of
 * staff. `GET /sites` is narrower, because it lists the stores a user may
 * work in. `defaultSiteId` is the one a new request starts on: the user's own
 * site, or head office.
 */
const listSiteOptions = async (req: Request, res: Response): Promise<any> => {
  try {
    if (req.user?.role === 'supplier') {
      return res.status(403).json({ success: false, message: 'Not authorized to access this route' });
    }

    const sites = await Site.find({ isDeleted: false, status: 'active' })
      .select('code name type')
      .sort({ type: 1, code: 1 })
      .lean();

    const home = userSiteId(req.user);
    const preferred =
      (sites as any[]).find((s) => String(s._id) === home) || (sites as any[]).find((s) => s.type === 'hq') || null;

    res.status(200).json({ success: true, data: sites, defaultSiteId: preferred?._id || null });
  } catch (error) {
    console.error('List site options error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default listSiteOptions;
