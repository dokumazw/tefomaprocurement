import mongoose from 'mongoose';
import {
  CONTRACT_DEFAULT_NOTICE_DAYS,
  CONTRACT_STATES,
  contractDaysLeft,
  contractState,
  dateKey,
  isBlank,
  text,
  toNumber,
  type ContractState
} from '@fossil/shared';
import { SupplierProfile } from '../models/index.js';

/**
 * Supplier contracts live on the supplier's record, signed document included
 * (stored inline as base64, up to 5 MB each, like compliance documents).
 *
 * Two rules keep that safe, and everything that touches contracts goes through
 * this file so they hold:
 *
 *  - Reads name the contract fields they want. `contracts` is not loaded by
 *    default, and asking for it whole in an inclusion list ("companyName
 *    contracts") would bring every file body with it, so CONTRACT_FIELDS lists
 *    the fields one by one and leaves `contracts.file.data` out. Only
 *    loadContractFile reads a body, one contract at a time.
 *  - Writes are single targeted updates ($push, positional $set). A profile
 *    loaded without its file bodies is never saved back.
 */

const CONTRACT_SUBFIELDS = [
  '_id',
  'title',
  'reference',
  'type',
  'startDate',
  'endDate',
  'value',
  'currency',
  'paymentTerms',
  'noticeDays',
  'notes',
  'file.name',
  'file.mimeType',
  'file.size',
  'file.uploadedBy',
  'file.uploadedAt',
  'createdBy',
  'createdAt',
  'updatedBy',
  'updatedAt',
  'termination'
];

/** Every contract field except the file body, for an inclusion projection. */
export const CONTRACT_FIELDS = CONTRACT_SUBFIELDS.map((field) => `contracts.${field}`).join(' ');

const SUPPLIER_FIELDS = 'companyName tradingName supplierCode status isDeleted user';

const USER_NAME = 'firstName lastName';
const CONTRACT_PEOPLE = [
  { path: 'contracts.createdBy', select: USER_NAME },
  { path: 'contracts.updatedBy', select: USER_NAME },
  { path: 'contracts.file.uploadedBy', select: USER_NAME },
  { path: 'contracts.termination.by', select: USER_NAME }
];

export function isObjectId(value: unknown): boolean {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}

function personName(person: any): string | undefined {
  if (!person || typeof person !== 'object' || !('firstName' in person || 'lastName' in person)) return undefined;
  return `${person.firstName || ''} ${person.lastName || ''}`.trim() || undefined;
}

export interface PresentedContract {
  _id: string;
  title: string;
  reference?: string;
  type: string;
  startDate: Date;
  endDate?: Date;
  value?: number;
  currency?: string;
  paymentTerms?: string;
  noticeDays: number;
  notes?: string;
  state: ContractState;
  /** Days to the end date; negative once passed, null with no end date. */
  daysLeft: number | null;
  hasDocument: boolean;
  document?: { name: string; mimeType?: string; size?: number; uploadedAt?: Date; uploadedBy?: string };
  createdAt?: Date;
  createdBy?: string;
  updatedAt?: Date;
  updatedBy?: string;
  termination?: { at: Date; reason?: string; by?: string; recordedAt?: Date };
}

/**
 * A stored contract as the screens show it: with its state for today, and the
 * people as names. The supplier's own view leaves out what is procurement's
 * business: the internal notes, the reason for a termination and the names of
 * the staff who handled the record.
 */
export function presentContract(
  contract: any,
  { forSupplier = false, now = new Date() }: { forSupplier?: boolean; now?: Date } = {}
): PresentedContract {
  const file = contract.file?.name ? contract.file : null;
  const termination = contract.termination?.at ? contract.termination : null;
  const out: PresentedContract = {
    _id: String(contract._id),
    title: contract.title,
    reference: contract.reference || undefined,
    type: contract.type,
    startDate: contract.startDate,
    endDate: contract.endDate || undefined,
    value: typeof contract.value === 'number' ? contract.value : undefined,
    currency: contract.currency || undefined,
    paymentTerms: contract.paymentTerms || undefined,
    noticeDays: typeof contract.noticeDays === 'number' ? contract.noticeDays : CONTRACT_DEFAULT_NOTICE_DAYS,
    state: contractState(contract, now),
    daysLeft: contractDaysLeft(contract, now),
    hasDocument: !!file,
    document: file
      ? { name: file.name, mimeType: file.mimeType || undefined, size: file.size, uploadedAt: file.uploadedAt }
      : undefined,
    termination: termination ? { at: termination.at } : undefined
  };
  if (forSupplier) return out;

  out.notes = contract.notes || undefined;
  out.createdAt = contract.createdAt;
  out.createdBy = personName(contract.createdBy);
  out.updatedAt = contract.updatedAt || undefined;
  out.updatedBy = personName(contract.updatedBy);
  if (out.document) out.document.uploadedBy = personName(file.uploadedBy);
  if (out.termination) {
    out.termination.reason = termination.reason;
    out.termination.by = personName(termination.by);
    out.termination.recordedAt = termination.recordedAt;
  }
  return out;
}

/** The supplier as the contract screens name it. */
function presentSupplier(supplier: any) {
  return {
    _id: String(supplier._id),
    companyName: supplier.companyName,
    tradingName: supplier.tradingName || undefined,
    supplierCode: supplier.supplierCode || undefined,
    status: supplier.status
  };
}

// Soonest to need attention first: contracts in their warning period, then the
// rest of those in force, those yet to start, and the finished ones last.
const STATE_ORDER: Record<ContractState, number> = { expiring: 0, active: 1, upcoming: 2, expired: 3, terminated: 4 };

function time(value: unknown): number {
  const t = value ? new Date(value as any).getTime() : NaN;
  return Number.isNaN(t) ? 0 : t;
}

/** Expiring soonest first; within the finished states, the most recently ended first. */
export function compareContracts(a: PresentedContract, b: PresentedContract): number {
  if (a.state !== b.state) return STATE_ORDER[a.state] - STATE_ORDER[b.state];
  switch (a.state) {
    case 'expiring':
    case 'active': {
      // A contract with no end date has nothing coming up, so it follows the dated ones.
      const left = a.daysLeft === null ? Number.POSITIVE_INFINITY : a.daysLeft;
      const right = b.daysLeft === null ? Number.POSITIVE_INFINITY : b.daysLeft;
      if (left !== right) return left < right ? -1 : 1;
      break;
    }
    case 'upcoming':
      if (time(a.startDate) !== time(b.startDate)) return time(a.startDate) - time(b.startDate);
      break;
    case 'expired':
      if (time(a.endDate) !== time(b.endDate)) return time(b.endDate) - time(a.endDate);
      break;
    case 'terminated':
      if (time(a.termination?.at) !== time(b.termination?.at)) return time(b.termination?.at) - time(a.termination?.at);
      break;
  }
  return a.title.localeCompare(b.title);
}

export interface SupplierContracts {
  supplier: ReturnType<typeof presentSupplier>;
  contracts: PresentedContract[];
}

/**
 * One supplier's contracts, soonest to need attention first; null when the
 * supplier does not exist. `filter` finds the supplier: by id for staff, by
 * signed-in user for the supplier's own view.
 */
export async function loadSupplierContracts(
  filter: Record<string, unknown>,
  { forSupplier = false, now = new Date() }: { forSupplier?: boolean; now?: Date } = {}
): Promise<SupplierContracts | null> {
  // The supplier's own view shows no staff names, so it does not look them up.
  const query: any = SupplierProfile.findOne(filter).select(`${SUPPLIER_FIELDS} ${CONTRACT_FIELDS}`);
  const supplier: any = await (forSupplier ? query : query.populate(CONTRACT_PEOPLE)).lean();
  if (!supplier || supplier.isDeleted) return null;
  const contracts = ((supplier.contracts || []) as any[])
    .map((contract) => presentContract(contract, { forSupplier, now }))
    .sort(compareContracts);
  return { supplier: presentSupplier(supplier), contracts };
}

export type RegisterRow = PresentedContract & { supplier: ReturnType<typeof presentSupplier> };

export interface RegisterFilters {
  state?: string;
  supplierId?: string;
  type?: string;
  search?: string;
}

export interface Register {
  rows: RegisterRow[];
  /** How many contracts are in each state, before the state filter is applied. */
  counts: Record<ContractState, number>;
  /** Suppliers that hold at least one contract, for the supplier filter. */
  suppliers: Array<{ _id: string; companyName: string; supplierCode?: string }>;
}

/**
 * Every supplier's contracts in one list, soonest to need attention first.
 *
 * The state is worked out per contract from today's date, so the filtering
 * and ordering are done here once the contracts are loaded (without their
 * files). A unit holds contracts in the hundreds at most.
 */
export async function loadContractRegister(filters: RegisterFilters = {}, now: Date = new Date()): Promise<Register> {
  const suppliers: any[] = await SupplierProfile.find({ isDeleted: false, 'contracts.0': { $exists: true } })
    .select(`${SUPPLIER_FIELDS} ${CONTRACT_FIELDS}`)
    .populate(CONTRACT_PEOPLE)
    .lean();

  const supplierOptions = suppliers
    .map((supplier) => ({
      _id: String(supplier._id),
      companyName: supplier.companyName as string,
      supplierCode: (supplier.supplierCode as string) || undefined
    }))
    .sort((a, b) => a.companyName.localeCompare(b.companyName));

  const search = text(filters.search).toLowerCase();
  let rows: RegisterRow[] = [];
  for (const supplier of suppliers) {
    if (filters.supplierId && String(supplier._id) !== filters.supplierId) continue;
    const named = presentSupplier(supplier);
    for (const contract of supplier.contracts || []) {
      if (filters.type && contract.type !== filters.type) continue;
      if (search) {
        const haystack = [contract.title, contract.reference, named.companyName, named.tradingName, named.supplierCode]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }
      rows.push({ ...presentContract(contract, { now }), supplier: named });
    }
  }

  const counts = Object.fromEntries(CONTRACT_STATES.map((state) => [state, 0])) as Record<ContractState, number>;
  for (const row of rows) counts[row.state] += 1;

  if (filters.state) rows = rows.filter((row) => row.state === filters.state);
  rows.sort(compareContracts);
  return { rows, counts, suppliers: supplierOptions };
}

/** A date input's day as the instant stored for it: midnight UTC, the same day in Zimbabwe. */
function storedDate(value: unknown): Date | undefined {
  const key = dateKey(value);
  return key ? new Date(`${key}T00:00:00.000Z`) : undefined;
}

function optionalText(value: unknown): string | undefined {
  return text(value) || undefined;
}

/** The editable details of a contract, from a request body that passed validateContract. */
function detailsFromInput(body: any) {
  const value = isBlank(body.value) ? undefined : (toNumber(body.value) as number);
  const noticeDays = isBlank(body.noticeDays) ? CONTRACT_DEFAULT_NOTICE_DAYS : (toNumber(body.noticeDays) as number);
  return {
    required: {
      title: text(body.title),
      type: text(body.type),
      startDate: storedDate(body.startDate) as Date,
      noticeDays
    },
    optional: {
      reference: optionalText(body.reference),
      endDate: storedDate(body.endDate),
      value,
      currency: optionalText(body.currency)?.toUpperCase(),
      paymentTerms: optionalText(body.paymentTerms),
      notes: optionalText(body.notes)
    } as Record<string, unknown>
  };
}

/** The stored form of an uploaded file, sized from the bytes that arrived. */
function fileFromInput(body: any, userId: unknown) {
  const data = String(body.fileData);
  const payload = data.includes(',') ? data.split(',')[1] : data;
  return {
    name: text(body.fileName),
    data,
    mimeType: optionalText(body.mimeType),
    size: Math.floor((payload?.length || 0) * 0.75),
    uploadedBy: userId,
    uploadedAt: new Date()
  };
}

function hasFile(body: any): boolean {
  return !isBlank(body?.fileData) && !isBlank(body?.fileName);
}

/** A supplier that can hold contracts, or null. */
export async function findContractSupplier(supplierId: string): Promise<any | null> {
  if (!isObjectId(supplierId)) return null;
  const supplier: any = await SupplierProfile.findOne({ _id: supplierId }).select(SUPPLIER_FIELDS).lean();
  return supplier && !supplier.isDeleted ? supplier : null;
}

/** One contract without its file body, or null. */
export async function findContract(supplierId: string, contractId: string): Promise<any | null> {
  if (!isObjectId(supplierId) || !isObjectId(contractId)) return null;
  const supplier: any = await SupplierProfile.findOne({ _id: supplierId, 'contracts._id': contractId })
    .select(`isDeleted ${CONTRACT_FIELDS}`)
    .lean();
  if (!supplier || supplier.isDeleted) return null;
  return (supplier.contracts || []).find((contract: any) => String(contract._id) === contractId) || null;
}

/** Adds a contract to the supplier's record and returns its id. The body has passed validateContract. */
export async function addContract(supplierId: string, body: any, userId: unknown): Promise<string> {
  const details = detailsFromInput(body);
  const contractId = new mongoose.Types.ObjectId();
  const contract: Record<string, unknown> = {
    _id: contractId,
    ...details.required,
    createdBy: userId,
    createdAt: new Date()
  };
  for (const [field, value] of Object.entries(details.optional)) {
    if (value !== undefined) contract[field] = value;
  }
  if (hasFile(body)) contract.file = fileFromInput(body, userId);

  await SupplierProfile.updateOne({ _id: supplierId, isDeleted: false }, { $push: { contracts: contract } });
  return String(contractId);
}

// A terminated contract is a closed record: the filter of every change leaves
// it out, so a change that races a termination cannot land after it.
function openContract(supplierId: string, contractId: string) {
  return {
    _id: supplierId,
    isDeleted: false,
    contracts: { $elemMatch: { _id: contractId, 'termination.at': { $exists: false } } }
  };
}

/**
 * Replaces a contract's details, and its document when a new file came with
 * them. False when the contract was not there to change (gone, or terminated).
 */
export async function updateContract(supplierId: string, contractId: string, body: any, userId: unknown): Promise<boolean> {
  const details = detailsFromInput(body);
  const set: Record<string, unknown> = {
    'contracts.$.updatedBy': userId,
    'contracts.$.updatedAt': new Date()
  };
  const unset: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(details.required)) set[`contracts.$.${field}`] = value;
  // An optional field left empty on the form is cleared, not kept.
  for (const [field, value] of Object.entries(details.optional)) {
    if (value === undefined) unset[`contracts.$.${field}`] = '';
    else set[`contracts.$.${field}`] = value;
  }
  if (hasFile(body)) set['contracts.$.file'] = fileFromInput(body, userId);

  const update: Record<string, unknown> = { $set: set };
  if (Object.keys(unset).length > 0) update.$unset = unset;
  const result = await SupplierProfile.updateOne(openContract(supplierId, contractId), update);
  return result.matchedCount > 0;
}

/**
 * Attaches the signed document, replacing any already there. Allowed on a
 * terminated contract as well, so a record can be completed after the event.
 * False when the contract was not there to change.
 */
export async function replaceContractFile(supplierId: string, contractId: string, body: any, userId: unknown): Promise<boolean> {
  const result = await SupplierProfile.updateOne({ _id: supplierId, isDeleted: false, 'contracts._id': contractId }, {
    $set: {
      'contracts.$.file': fileFromInput(body, userId),
      'contracts.$.updatedBy': userId,
      'contracts.$.updatedAt': new Date()
    }
  });
  return result.matchedCount > 0;
}

/** Records the termination. False when the contract was not there to terminate (gone, or already terminated). */
export async function terminateContract(supplierId: string, contractId: string, body: any, userId: unknown): Promise<boolean> {
  const result = await SupplierProfile.updateOne(openContract(supplierId, contractId), {
    $set: {
      'contracts.$.termination': {
        at: storedDate(body.date),
        reason: text(body.reason),
        by: userId,
        recordedAt: new Date()
      }
    }
  });
  return result.matchedCount > 0;
}

/**
 * One contract's signed document, in the shape the document sender takes; null
 * when the contract or its document is not there. `filter` finds the supplier:
 * by id for staff, by signed-in user for the supplier's own download. This is
 * the only read of a file body.
 */
export async function loadContractFile(
  filter: Record<string, unknown>,
  contractId: string
): Promise<{ filePath: string; fileName: string; mimeType?: string } | null> {
  if (!isObjectId(contractId)) return null;
  // The positional projection returns only the matching contract, body included.
  const supplier: any = await SupplierProfile.findOne({ ...filter, 'contracts._id': contractId })
    .select({ isDeleted: 1, 'contracts.$': 1 })
    .lean();
  if (!supplier || supplier.isDeleted) return null;
  const file = supplier.contracts?.[0]?.file;
  if (!file?.data) return null;
  return { filePath: file.data, fileName: file.name, mimeType: file.mimeType };
}
