import { dateKey, todayKey } from '../validation/rules.js';
import { isProcurementHead } from './roles.js';

/**
 * Supplier contracts: the agreements procurement holds with a supplier, kept
 * on the supplier's record with the signed document.
 */

type ContractUser = { role?: string | null; department?: any } | null | undefined;

/**
 * Who adds, edits and terminates contracts: procurement officers and the Head
 * of Procurement. Administrators run the system and only read business records.
 */
export function canManageContracts(user: ContractUser): boolean {
  return !!user && (user.role === 'procurement_officer' || isProcurementHead(user));
}

/** Who sees every supplier's contracts: procurement, the COO, finance and administrators. */
export function canReadContracts(user: ContractUser): boolean {
  if (!user) return false;
  return canManageContracts(user) || user.role === 'coo' || user.role === 'finance' || user.role === 'admin';
}

export const CONTRACT_TYPES = ['supply', 'service', 'framework', 'maintenance', 'lease', 'other'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  supply: 'Supply',
  service: 'Service',
  framework: 'Framework',
  maintenance: 'Maintenance',
  lease: 'Lease',
  other: 'Other'
};

/**
 * Where a contract stands today. It is worked out from the dates each time it
 * is shown and never stored, so it cannot go stale between visits.
 */
export const CONTRACT_STATES = ['upcoming', 'active', 'expiring', 'expired', 'terminated'] as const;
export type ContractState = (typeof CONTRACT_STATES)[number];

export const CONTRACT_STATE_LABELS: Record<ContractState, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  expiring: 'Expiring soon',
  expired: 'Expired',
  terminated: 'Terminated'
};

/** Days before the end date that warnings start, unless the contract says otherwise. */
export const CONTRACT_DEFAULT_NOTICE_DAYS = 60;
export const CONTRACT_MAX_NOTICE_DAYS = 365;

/** Procurement is reminded again this many days before the end date. */
export const CONTRACT_REMINDER_DAYS: readonly number[] = Object.freeze([30, 7]);

/**
 * A contract that ended longer ago than this is not announced as expired. It
 * stops an old contract, captured for the record, from raising a notice.
 */
export const CONTRACT_EXPIRED_NOTICE_DAYS = 14;

/** Largest signed document accepted: the same limit as a supplier's compliance documents. */
export const CONTRACT_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * File types the file picker offers, the ones the document endpoint serves
 * under their own type. As with supplier documents the upload itself is not
 * refused for its type; anything else is served back as a download.
 */
export const CONTRACT_DOCUMENT_EXTENSIONS: readonly string[] = Object.freeze([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'doc',
  'docx',
  'xls',
  'xlsx'
]);

/** The dates a contract's state is worked out from. */
export interface ContractDates {
  startDate?: unknown;
  /** Empty for a contract that runs until it is terminated. */
  endDate?: unknown;
  noticeDays?: number | null;
  termination?: { at?: unknown } | null;
}

function dayNumber(key: string): number {
  return Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000);
}

/**
 * Whole days from today to the end date, in Zimbabwe time. 0 on the end date
 * itself, negative once it has passed, null when the contract has no end date.
 */
export function contractDaysLeft(contract: ContractDates, now: Date = new Date()): number | null {
  const end = dateKey(contract.endDate);
  if (!end) return null;
  return dayNumber(end) - dayNumber(todayKey(now));
}

/** The warning period in days: the contract's own, or the default when it has none. */
export function contractNoticeDays(contract: ContractDates): number {
  const raw = contract.noticeDays;
  if (raw === null || raw === undefined) return CONTRACT_DEFAULT_NOTICE_DAYS;
  const days = Number(raw);
  return Number.isFinite(days) && days >= 0 ? Math.floor(days) : CONTRACT_DEFAULT_NOTICE_DAYS;
}

/**
 * Where a contract stands on a given day. The end date is the last day the
 * contract is in force, so it expires the day after.
 */
export function contractState(contract: ContractDates, now: Date = new Date()): ContractState {
  if (contract.termination?.at) return 'terminated';
  const daysLeft = contractDaysLeft(contract, now);
  if (daysLeft !== null && daysLeft < 0) return 'expired';
  const start = dateKey(contract.startDate);
  if (start && start > todayKey(now)) return 'upcoming';
  if (daysLeft !== null && daysLeft <= contractNoticeDays(contract)) return 'expiring';
  return 'active';
}

/** A notice the expiry job owes procurement for a contract. */
export interface ContractNotice {
  kind: 'expiring' | 'expired';
  /**
   * Which warning this is: the number of days of the warning stage reached, or
   * 'expired'. One notice is sent per contract, end date and stage.
   */
  stage: number | 'expired';
  /** Days to the end date; negative once it has passed. */
  daysLeft: number;
  /** The end date the notice is about, as YYYY-MM-DD. */
  endDate: string;
}

/**
 * The warning stages for a contract, furthest from the end date first: when
 * its own warning period starts, then the fixed reminders that fall inside it.
 * A contract with a 14-day warning period is warned at 14 and at 7 days.
 */
export function contractWarningStages(contract: ContractDates): number[] {
  const notice = contractNoticeDays(contract);
  if (notice <= 0) return [];
  const stages = new Set<number>([notice, ...CONTRACT_REMINDER_DAYS.filter((days) => days < notice)]);
  return [...stages].sort((a, b) => b - a);
}

/**
 * The notice due for a contract today, or null when none is.
 *
 * Only the stage the contract is in now is due, so a contract captured a week
 * before it ends raises the 7-day reminder alone and not the earlier ones as
 * well. Whether that notice has already gone out is the caller's to check.
 * A terminated contract, one with no end date, and one that has not started
 * the warning period are owed nothing. An upcoming contract is warned like any
 * other, since its end date still needs acting on.
 */
export function contractNoticeDue(contract: ContractDates, now: Date = new Date()): ContractNotice | null {
  if (contract.termination?.at) return null;
  const endDate = dateKey(contract.endDate);
  const daysLeft = contractDaysLeft(contract, now);
  if (!endDate || daysLeft === null) return null;

  if (daysLeft < 0) {
    return -daysLeft <= CONTRACT_EXPIRED_NOTICE_DAYS ? { kind: 'expired', stage: 'expired', daysLeft, endDate } : null;
  }

  // The tightest stage reached: the smallest one the days left still fit in.
  const reached = contractWarningStages(contract).filter((stage) => daysLeft <= stage);
  if (reached.length === 0) return null;
  return { kind: 'expiring', stage: Math.min(...reached), daysLeft, endDate };
}
