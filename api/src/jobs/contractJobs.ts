import {
  CONTRACT_TYPE_LABELS,
  contractNoticeDue,
  isProcurementHead,
  type ContractNotice,
  type ContractType
} from '@fossil/shared';
import { Notification, SupplierProfile, User } from '../models/index.js';
import { createNotifications } from '../services/notification.service.js';
import { CONTRACT_FIELDS } from '../services/supplierContract.service.js';
import { logger } from '../lib/logger.js';

export interface DueContractNotice {
  supplierId: string;
  companyName: string;
  contractId: string;
  title: string;
  reference?: string;
  type?: string;
  notice: ContractNotice;
}

/**
 * The notices owed today across the suppliers given, before checking which
 * have already gone out. Pure, so the fixture check can run it on made-up
 * contracts (scripts/check-contract-expiry.ts).
 */
export function dueContractNotices(suppliers: any[], now: Date = new Date()): DueContractNotice[] {
  const due: DueContractNotice[] = [];
  for (const supplier of suppliers) {
    if (!supplier || supplier.isDeleted) continue;
    for (const contract of supplier.contracts || []) {
      const notice = contractNoticeDue(contract, now);
      if (!notice) continue;
      due.push({
        supplierId: String(supplier._id),
        companyName: supplier.companyName,
        contractId: String(contract._id),
        title: contract.title,
        reference: contract.reference || undefined,
        type: contract.type,
        notice
      });
    }
  }
  return due;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The end date as the notice states it, e.g. "16 Nov 2026". */
function endDateText(key: string): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

/** Title and message of a notice, in the words procurement sees. */
export function contractNoticeText(item: DueContractNotice): { title: string; message: string } {
  const named = item.reference ? `${item.title} (${item.reference})` : item.title;
  const typeLabel = item.type ? CONTRACT_TYPE_LABELS[item.type as ContractType] : '';
  const kind = typeLabel ? `${typeLabel.toLowerCase()} contract` : 'contract';
  const ends = endDateText(item.notice.endDate);
  if (item.notice.kind === 'expired') {
    return {
      title: `Contract expired: ${item.companyName}`,
      message: `The ${kind} "${named}" with ${item.companyName} ended on ${ends}. Renew it, record a new contract or leave it to lapse.`
    };
  }
  const when =
    item.notice.daysLeft === 0 ? 'today' : item.notice.daysLeft === 1 ? 'tomorrow' : `in ${plural(item.notice.daysLeft, 'day')}`;
  return {
    title: `Contract ending ${when}: ${item.companyName}`,
    message: `The ${kind} "${named}" with ${item.companyName} ends on ${ends}. Decide whether to renew it before then.`
  };
}

/**
 * Procurement officers and the Head of Procurement: the people who look after
 * contracts. Loaded once per run, and only when there is something to send.
 */
async function contractRecipients(): Promise<any[]> {
  const users = await User.find({
    role: { $in: ['procurement_officer', 'department_head'] },
    status: 'active',
    isDeleted: false
  })
    .select('_id role email firstName lastName department')
    .populate('department', 'name code');
  return users.filter((user: any) => user.role === 'procurement_officer' || isProcurementHead(user));
}

/**
 * Warns procurement of supplier contracts nearing their end date, and tells
 * them once when one has ended. Runs inside each SBU's pass of the hourly jobs.
 *
 * A contract is warned when it enters its own warning period, again at 30 and
 * at 7 days, and once in the fortnight after it expires. Nothing is marked on
 * the contract: its state is worked out from its dates. Each notice is sent
 * once per contract, warning stage and end date, so a contract whose end date
 * is moved out is warned afresh, and none is repeated hour to hour. (Read
 * notices are kept 12 months, longer than any one warning stage lasts, so the
 * record of what was sent outlives the need for it.)
 *
 * An expired contract does not stop the supplier being used or paid; it only
 * warns.
 *
 * Returns how many notices it sent. Logs and swallows its own failure so the
 * jobs after it still run.
 */
export async function runContractExpiryJob(now: Date = new Date()): Promise<number> {
  try {
    // Contract fields are named one by one so no signed document is loaded.
    const suppliers = await SupplierProfile.find({
      isDeleted: false,
      contracts: { $elemMatch: { endDate: { $exists: true, $ne: null }, 'termination.at': { $exists: false } } }
    })
      .select(`companyName isDeleted ${CONTRACT_FIELDS}`)
      .lean();

    const due = dueContractNotices(suppliers, now);
    if (due.length === 0) return 0;

    let recipients: any[] | null = null;
    let sent = 0;
    for (const item of due) {
      const type = item.notice.kind === 'expired' ? 'supplier_contract_expired' : 'supplier_contract_expiring';
      const already = await Notification.exists({
        type,
        entity: 'SupplierProfile',
        entityId: item.supplierId,
        'metadata.contractId': item.contractId,
        'metadata.stage': item.notice.stage,
        'metadata.endDate': item.notice.endDate
      });
      if (already) continue;

      recipients ??= await contractRecipients();
      if (recipients.length === 0) {
        logger.warn('Contract expiry job: no procurement officer or Head of Procurement to notify');
        return sent;
      }

      const { title, message } = contractNoticeText(item);
      await createNotifications(recipients, {
        type,
        title,
        message,
        // Opens the supplier's page, where the contract is listed.
        entity: 'SupplierProfile',
        entityId: item.supplierId,
        metadata: {
          contractId: item.contractId,
          contractTitle: item.title,
          reference: item.reference,
          companyName: item.companyName,
          stage: item.notice.stage,
          endDate: item.notice.endDate,
          daysLeft: item.notice.daysLeft
        }
      });
      sent += recipients.length;
    }

    if (sent > 0) logger.info(`Contract expiry job: ${sent} notification(s)`);
    return sent;
  } catch (error) {
    logger.error('Contract expiry job failed:', error instanceof Error ? error.message : error);
    return 0;
  }
}
