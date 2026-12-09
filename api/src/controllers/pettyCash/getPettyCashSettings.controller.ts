import type { Request, Response } from 'express';

import { currentBaseCurrency } from '../../tenancy/sbuContext.js';
import { getPettyCashLimitUsd } from '../../services/sbuSettings.service.js';

/** What the petty cash forms need to know about the unit: its limit, if it sets one, and its currency. */
const getPettyCashSettings = async (_req: Request, res: Response): Promise<any> => {
  try {
    res.status(200).json({
      success: true,
      data: { limitUsd: await getPettyCashLimitUsd(), baseCurrency: currentBaseCurrency() }
    });
  } catch (error: any) {
    console.error('Get petty cash settings error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getPettyCashSettings;
