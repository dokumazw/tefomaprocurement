import type { Request } from 'express';

/** The contract form's fields, and nothing else, from a request body. */
export function contractBody(req: Request) {
  const body = req.body || {};
  return {
    title: body.title,
    reference: body.reference,
    type: body.type,
    startDate: body.startDate,
    endDate: body.endDate,
    value: body.value,
    currency: body.currency,
    paymentTerms: body.paymentTerms,
    noticeDays: body.noticeDays,
    notes: body.notes,
    ...documentBody(req)
  };
}

/** The uploaded document's fields from a request body. */
export function documentBody(req: Request) {
  const body = req.body || {};
  return { fileName: body.fileName, fileData: body.fileData, mimeType: body.mimeType };
}

/**
 * A contract as the audit trail records it: the details, never the file body
 * (megabytes of base64 that would also put the document in every audit read).
 */
export function auditedContract(contract: any) {
  if (!contract) return undefined;
  const { fileData: _fileData, file, document, ...rest } = contract;
  const named = file?.name || document?.name || contract.fileName;
  return { ...rest, ...(named ? { documentName: named } : {}) };
}

export function param(req: Request, name: string): string {
  const value = (req.params as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}
