import type { Request, Response } from 'express';
import { listProcurementOfficers } from '../../lib/officerAssignment.js';

/** The procurement officers stores can send a requisition to, for the picker on the review. */
const getProcurementOfficers = async (_req: Request, res: Response): Promise<any> => {
  try {
    res.status(200).json({ success: true, data: await listProcurementOfficers() });
  } catch (error) {
    console.error('Get procurement officers error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getProcurementOfficers;
