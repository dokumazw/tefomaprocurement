import type { Request, Response } from 'express';
import { sendDocumentFile } from '../../services/supplierDocuments.service.js';
import { loadContractFile, loadSupplierContracts } from '../../services/supplierContract.service.js';
import { param } from './shared.js';

/**
 * The signed-in supplier's own contracts, read only. Procurement's notes, the
 * reason for a termination and the names of the staff who handled them are
 * left out.
 */
export const getMyContracts = async (req: Request, res: Response): Promise<any> => {
  try {
    const result = await loadSupplierContracts({ user: req.user!._id }, { forSupplier: true });
    if (!result) return res.status(404).json({ success: false, message: 'Supplier profile not found' });
    res.status(200).json({ success: true, data: { contracts: result.contracts } });
  } catch (error: any) {
    console.error('Get my contracts error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/** The signed document of one of the supplier's own contracts. */
export const getMyContractDocument = async (req: Request, res: Response): Promise<any> => {
  try {
    // Found through the signed-in user, so another supplier's contract id finds nothing.
    const file = await loadContractFile({ user: req.user!._id }, param(req, 'contractId'));
    if (!file) return res.status(404).json({ success: false, message: 'Document not found' });
    sendDocumentFile(res, file);
  } catch (error: any) {
    console.error('Get my contract document error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
