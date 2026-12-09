import type { Request, Response } from 'express';
import { validateContract, validateContractDocument, validateContractTermination } from '@fossil/shared';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { sendDocumentFile } from '../../services/supplierDocuments.service.js';
import {
  addContract,
  findContract,
  findContractSupplier,
  loadContractFile,
  loadSupplierContracts,
  presentContract,
  replaceContractFile,
  terminateContract as recordTermination,
  updateContract as saveContractDetails
} from '../../services/supplierContract.service.js';
import { auditedContract, contractBody, documentBody, param } from './shared.js';

const SUPPLIER_NOT_FOUND = { success: false, message: 'Supplier not found' };
const CONTRACT_NOT_FOUND = { success: false, message: 'Contract not found' };
const TERMINATED = {
  success: false,
  message: 'This contract has been terminated, so its details can no longer be changed. Record a new contract instead.'
};

/** The supplier's contracts after a change, for the screen to show at once. */
async function respondWithContracts(res: Response, supplierId: string, status: number, message: string, extra = {}) {
  const result = await loadSupplierContracts({ _id: supplierId });
  res.status(status).json({ success: true, message, data: { ...result, ...extra } });
}

/** One supplier's contracts, for the Contracts section of the supplier's page. */
export const getSupplierContracts = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const result = await loadSupplierContracts({ _id: supplierId });
    if (!result) return res.status(404).json(SUPPLIER_NOT_FOUND);
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    if (error?.name === 'CastError') return res.status(404).json(SUPPLIER_NOT_FOUND);
    console.error('Get supplier contracts error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/** Add a contract, with its signed document if it is to hand. */
export const createContract = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const supplier = await findContractSupplier(supplierId);
    if (!supplier) return res.status(404).json(SUPPLIER_NOT_FOUND);

    const body = contractBody(req);
    if (refuseInvalid(res, validateContract(body))) return;

    const contractId = await addContract(supplierId, body, req.user!._id);

    await createAuditLog({
      action: 'create',
      entity: 'SupplierProfile',
      entityId: supplier._id,
      entityLabel: supplier.supplierCode || supplier.companyName,
      user: req.user,
      description: `Added contract "${String(body.title).trim()}" for ${supplier.companyName}`,
      newData: { contractId, ...auditedContract(body) },
      req
    });

    await respondWithContracts(res, supplierId, 201, 'Contract added', { contractId });
  } catch (error: any) {
    console.error('Create contract error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/** Change a contract's details, and its document when a new one comes with them. */
export const updateContract = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const contractId = param(req, 'contractId');
    const supplier = await findContractSupplier(supplierId);
    if (!supplier) return res.status(404).json(SUPPLIER_NOT_FOUND);
    const before = await findContract(supplierId, contractId);
    if (!before) return res.status(404).json(CONTRACT_NOT_FOUND);
    if (before.termination?.at) return res.status(409).json(TERMINATED);

    const body = contractBody(req);
    if (refuseInvalid(res, validateContract(body))) return;

    // Matched only while the contract is still open, so a termination that
    // landed in between is not overwritten.
    const changed = await saveContractDetails(supplierId, contractId, body, req.user!._id);
    if (!changed) return res.status(409).json(TERMINATED);

    await createAuditLog({
      action: 'update',
      entity: 'SupplierProfile',
      entityId: supplier._id,
      entityLabel: supplier.supplierCode || supplier.companyName,
      user: req.user,
      description: `Edited contract "${before.title}" for ${supplier.companyName}`,
      previousData: auditedContract(presentContract(before)),
      newData: auditedContract(body),
      metadata: { contractId },
      req
    });

    await respondWithContracts(res, supplierId, 200, 'Contract updated');
  } catch (error: any) {
    console.error('Update contract error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/**
 * Attach the signed document, or replace the one there. Allowed on a
 * terminated contract too, so the record can be completed after the event.
 */
export const replaceContractDocument = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const contractId = param(req, 'contractId');
    const supplier = await findContractSupplier(supplierId);
    if (!supplier) return res.status(404).json(SUPPLIER_NOT_FOUND);
    const before = await findContract(supplierId, contractId);
    if (!before) return res.status(404).json(CONTRACT_NOT_FOUND);

    const body = documentBody(req);
    if (refuseInvalid(res, validateContractDocument(body))) return;

    const changed = await replaceContractFile(supplierId, contractId, body, req.user!._id);
    if (!changed) return res.status(404).json(CONTRACT_NOT_FOUND);

    await createAuditLog({
      action: 'upload',
      entity: 'SupplierProfile',
      entityId: supplier._id,
      entityLabel: supplier.supplierCode || supplier.companyName,
      user: req.user,
      description: `${before.file?.name ? 'Replaced' : 'Attached'} the signed document of contract "${before.title}" for ${supplier.companyName}`,
      previousData: before.file?.name ? { documentName: before.file.name } : undefined,
      newData: { documentName: String(body.fileName).trim() },
      metadata: { contractId },
      req
    });

    await respondWithContracts(res, supplierId, 200, 'Document saved');
  } catch (error: any) {
    console.error('Replace contract document error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/** Terminate a contract before its end date, with the date and reason. */
export const terminateContract = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const contractId = param(req, 'contractId');
    const supplier = await findContractSupplier(supplierId);
    if (!supplier) return res.status(404).json(SUPPLIER_NOT_FOUND);
    const before = await findContract(supplierId, contractId);
    if (!before) return res.status(404).json(CONTRACT_NOT_FOUND);
    if (before.termination?.at) {
      return res.status(409).json({ success: false, message: 'This contract has already been terminated' });
    }

    const { date, reason } = req.body || {};
    if (refuseInvalid(res, validateContractTermination({ date, reason }))) return;

    const changed = await recordTermination(supplierId, contractId, { date, reason }, req.user!._id);
    if (!changed) return res.status(409).json({ success: false, message: 'This contract has already been terminated' });

    await createAuditLog({
      action: 'cancel',
      entity: 'SupplierProfile',
      entityId: supplier._id,
      entityLabel: supplier.supplierCode || supplier.companyName,
      user: req.user,
      description: `Terminated contract "${before.title}" with ${supplier.companyName}`,
      newData: { terminatedOn: date, reason: String(reason).trim() },
      metadata: { contractId },
      req
    });

    await respondWithContracts(res, supplierId, 200, 'Contract terminated');
  } catch (error: any) {
    console.error('Terminate contract error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/** One contract's signed document, for the staff viewer. */
export const getContractDocument = async (req: Request, res: Response): Promise<any> => {
  try {
    const supplierId = param(req, 'supplierId');
    const file = await loadContractFile({ _id: supplierId }, param(req, 'contractId'));
    if (!file) return res.status(404).json({ success: false, message: 'Document not found' });
    sendDocumentFile(res, file);
  } catch (error: any) {
    if (error?.name === 'CastError') return res.status(404).json({ success: false, message: 'Document not found' });
    console.error('Get contract document error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
