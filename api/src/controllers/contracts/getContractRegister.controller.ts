import type { Request, Response } from 'express';
import { CONTRACT_STATES, CONTRACT_TYPES } from '@fossil/shared';
import { isObjectId, loadContractRegister } from '../../services/supplierContract.service.js';

function oneOfList(value: unknown, list: readonly string[]): string | undefined {
  return typeof value === 'string' && list.includes(value) ? value : undefined;
}

/**
 * The contracts register: every supplier's contracts, soonest to need
 * attention first. Filters by state, supplier and type, and searches title,
 * reference and supplier name. `all=1` returns every match, for the CSV.
 */
const getContractRegister = async (req: Request, res: Response): Promise<any> => {
  try {
    const { state, supplierId, type, search } = req.query;
    const register = await loadContractRegister({
      state: oneOfList(state, CONTRACT_STATES),
      supplierId: isObjectId(supplierId) ? (supplierId as string) : undefined,
      type: oneOfList(type, CONTRACT_TYPES),
      search: typeof search === 'string' ? search.trim().slice(0, 100) : undefined
    });

    const total = register.rows.length;
    const all = req.query.all === '1' || req.query.all === 'true';
    const limit = all ? Math.max(total, 1) : Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 100);
    const pages = Math.max(Math.ceil(total / limit), 1);
    const page = all ? 1 : Math.min(Math.max(parseInt(String(req.query.page), 10) || 1, 1), pages);
    const contracts = register.rows.slice((page - 1) * limit, page * limit);

    res.status(200).json({
      success: true,
      data: {
        contracts,
        counts: register.counts,
        suppliers: register.suppliers,
        pagination: { page, limit, total, pages }
      }
    });
  } catch (error: any) {
    console.error('Get contract register error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getContractRegister;
