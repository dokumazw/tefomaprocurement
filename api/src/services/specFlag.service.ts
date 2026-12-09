import mongoose from 'mongoose';
import type { Request } from 'express';
import {
  EQUIPMENT_FIELD_KEYS,
  MAX_ATTACHMENTS_PER_LINE,
  SPEC_FLAG_SOURCES,
  SPEC_FLAG_SOURCE_LABELS,
  TEXT_LIMITS,
  canFlagRequisitionStatus,
  isProcurementHead,
  lineHasSpecification,
  type SpecFlagSource
} from '@fossil/shared';
import { Department, PurchaseRequisition, RFQ, User } from '../models/index.js';
import { createAuditLog } from '../middleware/index.js';
import { canActOnDepartment } from '../lib/departmentScope.js';
import { createNotification } from './notification.service.js';
import { sanitiseAttachments, sanitiseEquipment } from './lineAttachments.service.js';

/**
 * Raising and resolving "this request lacks specification" flags on a
 * purchase requisition (PurchaseRequisition.specFlags).
 *
 * Other features raise flags through here rather than writing the array
 * themselves, so the requester's notice, the history entry and
 * `specIncomplete` are always kept together.
 *
 * A flag is a question, never a gate: nothing here stops a requisition from
 * being submitted, approved, sourced or ordered.
 */

export interface RaiseSpecFlagInput {
  requisitionId: mongoose.Types.ObjectId | string;
  source: SpecFlagSource;
  reason: string;
  /** The requisition line it is about, when it is about one. */
  lineId?: mongoose.Types.ObjectId | string;
  /** Who raised it. Leave out for the system's own check. */
  raisedBy?: { _id: unknown; role?: string } | null;
  /** For `supplier_query`: the RFQ and the question that raised it. */
  rfqId?: mongoose.Types.ObjectId | string;
  clarificationId?: mongoose.Types.ObjectId | string;
}

const DETAIL_ADDED = 'Detail was added to the item';
const LINE_REMOVED = 'The item was removed from the request';

/** RFQs that are still being prepared, quoted on or evaluated: detail added now may not reach the suppliers. */
const RFQ_IN_PROGRESS = ['draft', 'open', 'closed', 'evaluating'];

/** How each source reads at the start of a notice. */
const SOURCE_SUBJECT: Record<SpecFlagSource, string> = {
  system: 'The check on submission',
  department_head: 'Your department head',
  stores: 'Stores',
  procurement: 'Procurement',
  supplier_query: 'A supplier'
};

const idOf = (value: any): string => (value === null || value === undefined ? '' : String(value._id ?? value));
const trimmed = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim());
const isOpen = (flag: any): boolean => !flag?.resolvedAt;

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] || '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function lineIndexOf(requisition: any, lineId: unknown): number {
  const target = idOf(lineId);
  if (!target) return -1;
  return (requisition.items || []).findIndex((line: any) => idOf(line._id) === target);
}

/** `item 2, "Hydraulic hose"`: how a line is named in reasons, notices and the history. */
function lineLabel(requisition: any, lineId: unknown): string {
  const index = lineIndexOf(requisition, lineId);
  if (index === -1) return '';
  const description = trimmed(requisition.items[index].description);
  return description ? `item ${index + 1}, "${description}"` : `item ${index + 1}`;
}

/* ── Who may do what ─────────────────────────────────────────────────── */

/** A procurement officer, or the head of the Procurement department. */
export function isProcurementUser(user: any): boolean {
  return user?.role === 'procurement_officer' || isProcurementHead(user);
}

/**
 * The capacity in which this user may ask for more detail on the requisition:
 * procurement, stores, or the head of its department. Null for everyone else.
 */
export async function flagSourceFor(user: any, requisition: any): Promise<SpecFlagSource | null> {
  if (isProcurementUser(user)) return 'procurement';
  if (user?.role === 'stores_officer') return 'stores';
  if (user?.role === 'department_head' && (await canActOnDepartment(user, requisition.department))) {
    return 'department_head';
  }
  return null;
}

/**
 * Whether the user may read a requisition's flags: its requester, the head of
 * its department, and the roles that see every department's requisitions.
 * Stores officers review every department's requests, so they are among them.
 */
export async function canSeeSpecFlags(user: any, requisition: any): Promise<boolean> {
  const role = user?.role;
  if (!role || role === 'supplier') return false;
  if (idOf(requisition.requestedBy) === idOf(user._id)) return true;
  if (['procurement_officer', 'finance', 'coo', 'admin', 'stores_officer'].includes(role)) return true;
  if (role === 'department_head') {
    return isProcurementHead(user) || (await canActOnDepartment(user, requisition.department));
  }
  return false;
}

/* ── Who is told ─────────────────────────────────────────────────────── */

async function departmentHeadIds(departmentId: unknown): Promise<string[]> {
  if (!departmentId) return [];
  const [department, heads] = await Promise.all([
    Department.findById(departmentId).select('head deputyHead').lean(),
    User.find({ department: departmentId, role: 'department_head', status: 'active', isDeleted: false })
      .select('_id')
      .lean()
  ]);
  const ids = new Set<string>(heads.map((head: any) => idOf(head._id)));
  for (const lead of [(department as any)?.head, (department as any)?.deputyHead]) {
    if (lead) ids.add(idOf(lead));
  }
  return Array.from(ids);
}

/** Procurement officers and the head of Procurement. */
async function procurementUserIds(): Promise<string[]> {
  const users = await User.find({
    role: { $in: ['procurement_officer', 'department_head'] },
    status: 'active',
    isDeleted: false
  })
    .select('_id role department')
    .populate('department', 'name code')
    .lean();
  return users.filter((user: any) => isProcurementUser(user)).map((user: any) => idOf(user._id));
}

async function tell(recipients: Iterable<string>, notification: Record<string, any>): Promise<void> {
  const unique = Array.from(new Set(recipients)).filter(Boolean);
  // createNotification never throws; it logs and returns null.
  await Promise.all(unique.map((recipient) => createNotification({ ...notification, recipient } as any)));
}

/** The RFQ raised from this requisition that suppliers may still be quoting on, if any. */
async function rfqInProgress(requisitionId: unknown): Promise<{ _id: any; rfqNumber: string; status: string } | null> {
  const rfq = await RFQ.findOne({
    purchaseRequisition: requisitionId,
    status: { $in: RFQ_IN_PROGRESS },
    isDeleted: { $ne: true }
  })
    .select('rfqNumber status')
    .sort({ createdAt: -1 })
    .lean();
  return (rfq as any) || null;
}

/* ── The check on submission ─────────────────────────────────────────── */

async function tellOfSystemFlags(requisition: any, bare: string[]): Promise<void> {
  const requesterId = idOf(requisition.requestedBy);
  const number = requisition.requisitionNumber;
  const one = bare.length === 1;
  const notification = {
    type: 'spec_flag_raised',
    title: 'More specification needed',
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    metadata: { source: 'system', lines: bare.length }
  };

  await tell([requesterId], {
    ...notification,
    message:
      `Requisition ${number} has gone for approval, but ${one ? `${bare[0]} has` : `${bare.length} items have`} ` +
      'no specification, catalogue item, equipment details or photo. Open it to add the detail a supplier will need.'
  });

  const heads = (await departmentHeadIds(requisition.department)).filter((id) => id !== requesterId);
  await tell(heads, {
    ...notification,
    message:
      `Requisition ${number} was submitted with ${one ? 'an item that has' : `${bare.length} items that have`} ` +
      `no specification: ${joinList(bare)}. The requester has been asked to add it.`
  });
}

/**
 * The check made when a requisition is submitted: every line with no
 * specification text, catalogue item, equipment details or attachment gets one
 * open system flag. A line that has gained detail since an earlier submission
 * has its system flag closed, and a line already flagged is not flagged twice.
 *
 * Changes the document in memory; the caller's own save stores it. Never
 * throws, so a failed check cannot stop a submission.
 */
export function flagLinesWithoutSpecification(requisition: any): void {
  try {
    const now = new Date();
    const lines: any[] = requisition.items || [];
    if (!requisition.specFlags) requisition.specFlags = [];
    const flags: any[] = requisition.specFlags;

    let closed = 0;
    for (const flag of flags) {
      if (flag.source !== 'system' || !isOpen(flag)) continue;
      const index = lineIndexOf(requisition, flag.lineId);
      if (index !== -1 && !lineHasSpecification(lines[index])) continue;
      flag.resolvedAt = now;
      flag.resolution = index === -1 ? LINE_REMOVED : DETAIL_ADDED;
      closed += 1;
    }

    const bare: string[] = [];
    lines.forEach((line, index) => {
      if (lineHasSpecification(line)) return;
      const lineId = idOf(line._id);
      const alreadyOpen = flags.some(
        (flag) => flag.source === 'system' && isOpen(flag) && idOf(flag.lineId) === lineId
      );
      if (alreadyOpen) return;

      const label = lineLabel(requisition, line._id) || `item ${index + 1}`;
      flags.push({
        source: 'system',
        reason: `${label.charAt(0).toUpperCase()}${label.slice(1)} was submitted with no specification, catalogue item, equipment details or photo.`,
        lineId: line._id,
        raisedAt: now
      });
      bare.push(label);
    });

    if (bare.length === 0 && closed === 0) return;

    requisition.statusHistory = requisition.statusHistory || [];
    if (bare.length > 0) {
      requisition.statusHistory.push({
        action: 'spec_flagged',
        role: 'system',
        comments: `Checked on submission: no specification for ${joinList(bare)}`,
        timestamp: now
      });
    }
    if (closed > 0) {
      requisition.statusHistory.push({
        action: 'spec_resolved',
        role: 'system',
        comments: `Checked on submission: ${closed === 1 ? '1 earlier flag' : `${closed} earlier flags`} no longer applies`,
        timestamp: now
      });
    }

    // Not waited for: the submission should not be held up by notices.
    if (bare.length > 0) {
      tellOfSystemFlags(requisition, bare).catch((error) =>
        console.error('Specification flag notice failed:', error)
      );
    }
  } catch (error) {
    console.error('Specification check on submission failed:', error);
  }
}

/**
 * Closes the open flags about lines that are no longer on the requisition,
 * for the caller that has just removed one. Changes the document in memory;
 * the caller's own save stores it. Never throws.
 */
export function closeSpecFlagsForRemovedLines(requisition: any): void {
  try {
    const now = new Date();
    for (const flag of requisition.specFlags || []) {
      if (!isOpen(flag) || !flag.lineId) continue;
      if (lineIndexOf(requisition, flag.lineId) !== -1) continue;
      flag.resolvedAt = now;
      flag.resolution = LINE_REMOVED;
    }
  } catch (error) {
    console.error('Closing specification flags for a removed item failed:', error);
  }
}

/* ── Asking for more detail ──────────────────────────────────────────── */

async function tellOfRaisedFlag(requisition: any, flag: any, lineText: string): Promise<void> {
  const requesterId = idOf(requisition.requestedBy);
  const raiserId = idOf(flag.raisedBy);
  const source: SpecFlagSource = flag.source;
  const about = lineText ? ` for ${lineText}` : '';
  const number = requisition.requisitionNumber;
  const notification = {
    type: 'spec_flag_raised',
    title: 'More specification needed',
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    // Which supplier asked is procurement's to know, not the department's.
    relatedUser: source === 'supplier_query' ? undefined : flag.raisedBy,
    metadata: { flagId: idOf(flag._id), source }
  };

  if (requesterId && requesterId !== raiserId) {
    await tell([requesterId], {
      ...notification,
      message: `${SOURCE_SUBJECT[source]} asked for more detail${about} on requisition ${number}: ${flag.reason}`
    });
  }

  // The department head hears of it when someone else asked.
  if (source !== 'department_head') {
    const heads = (await departmentHeadIds(requisition.department)).filter(
      (id) => id !== requesterId && id !== raiserId
    );
    const subject = source === 'system' ? SOURCE_SUBJECT.system : SOURCE_SUBJECT[source].replace(/^Your /, 'The ');
    await tell(heads, {
      ...notification,
      message: `${subject} asked the requester for more detail${about} on requisition ${number}: ${flag.reason}`
    });
  }
}

/**
 * Adds an open flag to the requisition and tells the requester. Returns the
 * new flag's id, or null when the requisition does not exist or can no longer
 * be flagged. Never throws: a flag that cannot be raised must not fail the
 * action that tried to raise it.
 */
export async function raiseSpecFlag(input: RaiseSpecFlagInput): Promise<string | null> {
  try {
    const reason = trimmed(input?.reason).slice(0, TEXT_LIMITS.long);
    if (!reason || !SPEC_FLAG_SOURCES.includes(input.source)) return null;
    if (!mongoose.isValidObjectId(input.requisitionId)) return null;

    // The lines' names only: their photos are large and not needed here.
    const requisition: any = await PurchaseRequisition.findById(input.requisitionId)
      .select('requisitionNumber status isDeleted department requestedBy specFlags items._id items.description')
      .lean();
    if (!requisition || requisition.isDeleted || !canFlagRequisitionStatus(requisition.status)) return null;

    // A supplier's question is flagged once, however often it is passed on.
    const clarificationId = mongoose.isValidObjectId(input.clarificationId) ? idOf(input.clarificationId) : '';
    if (clarificationId) {
      const existing = (requisition.specFlags || []).find(
        (flag: any) => isOpen(flag) && idOf(flag.clarificationId) === clarificationId
      );
      if (existing) return idOf(existing._id);
    }

    // A line that is not on the requisition (an RFQ's own line id, say) makes
    // the flag about the whole request rather than losing it.
    const lineIndex = lineIndexOf(requisition, input.lineId);
    const lineId = lineIndex === -1 ? undefined : requisition.items[lineIndex]._id;
    const lineText = lineLabel(requisition, lineId);

    const raisedById = input.raisedBy?._id ? idOf(input.raisedBy._id) : '';
    const now = new Date();
    const flag: any = {
      _id: new mongoose.Types.ObjectId(),
      source: input.source,
      reason,
      raisedAt: now
    };
    if (lineId) flag.lineId = lineId;
    if (raisedById && mongoose.isValidObjectId(raisedById)) flag.raisedBy = new mongoose.Types.ObjectId(raisedById);
    if (mongoose.isValidObjectId(input.rfqId)) flag.rfq = new mongoose.Types.ObjectId(idOf(input.rfqId));
    if (clarificationId) flag.clarificationId = new mongoose.Types.ObjectId(clarificationId);

    const history: any = {
      action: 'spec_flagged',
      role: flag.raisedBy ? input.raisedBy?.role || input.source : 'system',
      comments: `${SPEC_FLAG_SOURCE_LABELS[input.source]}: more detail asked for${lineText ? ` on ${lineText}` : ''}. ${reason}`,
      timestamp: now
    };
    if (flag.raisedBy) history.by = flag.raisedBy;

    // Pushed in one update, not load-change-save, so a caller holding its own
    // copy of the requisition does not overwrite the flag or lose its own work.
    const written = await PurchaseRequisition.updateOne(
      { _id: requisition._id },
      { $push: { specFlags: flag, statusHistory: history }, $set: { specIncomplete: true } }
    );
    if (!written.matchedCount) return null;

    if (flag.raisedBy) {
      await createAuditLog({
        action: 'update',
        entity: 'PurchaseRequisition',
        entityId: requisition._id,
        user: input.raisedBy,
        entityLabel: requisition.requisitionNumber,
        description: `Asked for more specification on requisition ${requisition.requisitionNumber}${lineText ? ` (${lineText})` : ''}`,
        newData: { specFlag: { source: input.source, reason, lineId: lineId ? idOf(lineId) : undefined } }
      } as any);
    }

    await tellOfRaisedFlag(requisition, flag, lineText).catch((error) =>
      console.error('Specification flag notice failed:', error)
    );

    return idOf(flag._id);
  } catch (error) {
    console.error('Raise specification flag error:', error);
    return null;
  }
}

/* ── Supplying detail, and closing a flag ────────────────────────────── */

async function tellOfResolvedFlag(
  requisition: any,
  flag: any,
  options: { by: any; lineText: string; note: string; supplied: boolean; rfq: { _id: any; rfqNumber: string } | null }
): Promise<void> {
  const { by, lineText, note, supplied, rfq } = options;
  const byId = idOf(by);
  const about = lineText ? ` for ${lineText}` : '';
  const number = requisition.requisitionNumber;
  const notification = {
    type: 'spec_flag_resolved',
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    relatedUser: by._id,
    metadata: { flagId: idOf(flag._id), source: flag.source, rfq: rfq ? idOf(rfq._id) : undefined }
  };
  const told = new Set<string>([byId]);

  // New detail on a request whose RFQ is already out changes nothing the
  // suppliers can see. Procurement decides whether they need to be told.
  if (supplied && (rfq || flag.source === 'supplier_query')) {
    const procurement = (await procurementUserIds()).filter((id) => !told.has(id));
    await tell(procurement, {
      ...notification,
      title: rfq ? 'Detail added after the RFQ was raised' : 'Specification supplied',
      message: rfq
        ? `Detail was added${about} on requisition ${number} after ${rfq.rfqNumber} was raised. The RFQ has not been changed: check whether the suppliers need to be told.`
        : `The detail a supplier asked for${about} on requisition ${number} has been supplied.`
    });
    procurement.forEach((id) => told.add(id));
  }

  // Whoever asked. A supplier's answer reaches them through procurement.
  const raiserId = idOf(flag.raisedBy);
  if (raiserId && !told.has(raiserId) && flag.source !== 'supplier_query') {
    await tell([raiserId], {
      ...notification,
      title: supplied ? 'Specification supplied' : 'Request for detail closed',
      message: supplied
        ? `The detail you asked for${about} on requisition ${number} has been supplied.`
        : `Your request for more detail${about} on requisition ${number} was closed: ${note}`
    });
    told.add(raiserId);
  }

  // Closed without detail: the requester has nothing left to do, and is told so.
  const requesterId = idOf(requisition.requestedBy);
  if (!supplied && requesterId && !told.has(requesterId)) {
    await tell([requesterId], {
      ...notification,
      title: 'No more detail needed',
      message: `The request for more detail${about} on requisition ${number} was closed: ${note}`
    });
  }
}

export interface SpecFlagActionResult {
  ok: boolean;
  /** HTTP status when refused. */
  status?: number;
  message: string;
  errors?: Record<string, string>;
  /** The RFQ already raised from the requisition, when procurement was told of the new detail. */
  rfq?: { _id: any; rfqNumber: string } | null;
}

/**
 * The requester's answer to an open flag. For a line it can only add:
 * specification text goes after what is there, equipment fields are filled
 * in, photos join the ones attached. Nothing else on the line or the
 * requisition is touched. For a flag about the whole request, the answer is
 * the note.
 *
 * `requisition` is the full document and `flag` one of its open flags; the
 * caller has checked who is asking and validated the input.
 */
export async function supplySpecDetail(
  requisition: any,
  flag: any,
  input: { specification?: unknown; equipment?: unknown; attachments?: unknown; note?: unknown },
  req: Request
): Promise<SpecFlagActionResult> {
  const user = req.user!;
  const now = new Date();
  const note = trimmed(input.note);
  const lineText = lineLabel(requisition, flag.lineId);
  const added: string[] = [];
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  let resolution = note;

  if (flag.lineId) {
    const line = (requisition.items as any).id(flag.lineId);
    if (!line) {
      // Nothing left to describe: the flag closes and the requester is told why.
      closeSpecFlagsForRemovedLines(requisition);
      await requisition.save();
      return { ok: true, message: 'That item was removed from the requisition, so no more detail is needed.' };
    }

    // Photos are checked before anything on the line changes, counting the ones it has.
    const attachments = sanitiseAttachments(input.attachments, user._id);
    const held = (line.attachments || []).length;
    const room = MAX_ATTACHMENTS_PER_LINE - held;
    if (attachments.ok && (attachments.value?.length || 0) > room) {
      const message =
        room <= 0
          ? `This item already has ${MAX_ATTACHMENTS_PER_LINE} photos, the most one item can carry`
          : `This item already has ${held} ${held === 1 ? 'photo' : 'photos'}; attach no more than ${room} more`;
      return { ok: false, status: 400, message, errors: { attachments: message } };
    }
    if (!attachments.ok) {
      const message = attachments.message || 'Attach the photos again';
      return { ok: false, status: 400, message, errors: { attachments: message } };
    }

    const extra = trimmed(input.specification);
    if (extra) {
      const existing = trimmed(line.specification) || trimmed(line.specifications);
      previous.specification = existing || undefined;
      line.specification = existing ? `${existing}\n${extra}` : extra;
      next.specification = line.specification;
      added.push('a specification');
    }

    // Equipment fields are only filled in where empty: this answer adds to
    // the line, it does not rewrite what the approver already saw.
    const equipment = sanitiseEquipment(input.equipment);
    if (equipment) {
      const before: Record<string, string> = {};
      const merged: Record<string, string> = {};
      let filled = 0;
      for (const key of EQUIPMENT_FIELD_KEYS) {
        const current = trimmed(line.equipment?.[key]);
        if (current) before[key] = current;
        else if (equipment[key]) filled += 1;
        const value = current || equipment[key];
        if (value) merged[key] = value;
      }
      if (filled > 0) {
        previous.equipment = before;
        line.equipment = merged;
        next.equipment = merged;
        added.push('equipment details');
      }
    }

    if (attachments.value?.length) {
      if (line.attachments) line.attachments.push(...attachments.value);
      else line.attachments = attachments.value;
      const count = attachments.value.length;
      next.attachments = attachments.value.map((attachment: any) => attachment.fileName);
      added.push(count === 1 ? 'a photo' : `${count} photos`);
    }

    if (added.length === 0) {
      const message = 'Add a specification, equipment details or a photo';
      return { ok: false, status: 400, message, errors: { specification: message } };
    }
    resolution = `Added ${joinList(added)}${note ? `. ${note}` : ''}`;

    // The check on submission asked the same of this line, and has its answer too.
    for (const other of requisition.specFlags as any[]) {
      if (other === flag || other.source !== 'system' || !isOpen(other)) continue;
      if (idOf(other.lineId) !== idOf(flag.lineId) || !lineHasSpecification(line)) continue;
      other.resolvedAt = now;
      other.resolution = DETAIL_ADDED;
    }
  }

  flag.resolvedBy = user._id;
  flag.resolvedAt = now;
  flag.resolution = resolution;

  requisition.statusHistory.push({
    action: 'spec_resolved',
    by: user._id,
    role: user.role,
    comments: lineText
      ? `Supplied detail for ${lineText}: ${joinList(added)}${note ? `. ${note}` : ''}`
      : `Answered a request for more detail: ${note}`,
    timestamp: now
  });

  await requisition.save(); // pre-save works out specIncomplete from the flags left open

  await createAuditLog({
    action: 'update',
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    user,
    entityLabel: requisition.requisitionNumber,
    description: `Supplied specification detail on requisition ${requisition.requisitionNumber}${lineText ? ` (${lineText})` : ''}`,
    previousData: previous,
    newData: { ...next, specFlag: { id: idOf(flag._id), resolution } },
    req
  });

  // Whether the suppliers are already looking at the old wording.
  const rfq = await rfqInProgress(requisition._id).catch(() => null);
  await tellOfResolvedFlag(requisition, flag, { by: user, lineText, note, supplied: true, rfq }).catch((error) =>
    console.error('Specification flag notice failed:', error)
  );

  return {
    ok: true,
    rfq,
    message: rfq
      ? `Detail saved. ${rfq.rfqNumber} has already been raised from this requisition, so procurement has been told.`
      : 'Detail saved. Thank you.'
  };
}

/**
 * Closes an open flag without more detail, with the reason why. The caller
 * has checked that the user raised it or is in procurement.
 */
export async function closeSpecFlag(requisition: any, flag: any, note: string, req: Request): Promise<SpecFlagActionResult> {
  const user = req.user!;
  const now = new Date();
  const lineText = lineLabel(requisition, flag.lineId);

  flag.resolvedBy = user._id;
  flag.resolvedAt = now;
  flag.resolution = note;

  requisition.statusHistory.push({
    action: 'spec_resolved',
    by: user._id,
    role: user.role,
    comments: `Closed a request for more detail${lineText ? ` on ${lineText}` : ''}: ${note}`,
    timestamp: now
  });

  await requisition.save();

  await createAuditLog({
    action: 'update',
    entity: 'PurchaseRequisition',
    entityId: requisition._id,
    user,
    entityLabel: requisition.requisitionNumber,
    description: `Closed a specification flag on requisition ${requisition.requisitionNumber}${lineText ? ` (${lineText})` : ''}`,
    newData: { specFlag: { id: idOf(flag._id), resolution: note } },
    req
  });

  await tellOfResolvedFlag(requisition, flag, { by: user, lineText, note, supplied: false, rfq: null }).catch((error) =>
    console.error('Specification flag notice failed:', error)
  );

  return { ok: true, message: 'Closed. No more detail is being asked for.' };
}

/* ── What the screens are shown ──────────────────────────────────────── */

type Person = { _id: string; name: string; role?: string } | null;

/** Names for the people a set of flags mention, from one query. */
export async function peopleByFlagIds(flags: any[]): Promise<Map<string, Person>> {
  const ids = new Set<string>();
  for (const flag of flags) {
    if (flag?.raisedBy) ids.add(idOf(flag.raisedBy));
    if (flag?.resolvedBy) ids.add(idOf(flag.resolvedBy));
  }
  const people = new Map<string, Person>();
  if (ids.size === 0) return people;
  const users = await User.find({ _id: { $in: Array.from(ids) } })
    .select('firstName lastName role')
    .lean();
  for (const user of users as any[]) {
    people.set(idOf(user._id), {
      _id: idOf(user._id),
      name: [user.firstName, user.lastName].filter(Boolean).join(' '),
      role: user.role
    });
  }
  return people;
}

/**
 * One flag as the screens show it. `lines` are the requisition's lines, for
 * the item's number and name; `viewer` decides what the user may do with it
 * and whether a supplier is named.
 */
export function specFlagView(
  flag: any,
  context: {
    lines: any[];
    people: Map<string, Person>;
    live: boolean;
    viewer: { id: string; isRequester: boolean; isProcurement: boolean; seesSuppliers: boolean };
  }
): Record<string, unknown> {
  const { lines, people, live, viewer } = context;
  const open = isOpen(flag);
  const lineId = flag.lineId ? idOf(flag.lineId) : null;
  const lineIndex = lineId ? lines.findIndex((line: any) => idOf(line._id) === lineId) : -1;
  const source: SpecFlagSource = flag.source;
  // Which supplier asked stays with procurement: quotes are sealed from the departments.
  const nameRaiser = source !== 'supplier_query' || viewer.seesSuppliers;
  const raiserId = flag.raisedBy ? idOf(flag.raisedBy) : '';

  return {
    _id: idOf(flag._id),
    source,
    sourceLabel: SPEC_FLAG_SOURCE_LABELS[source] || source,
    reason: flag.reason,
    lineId,
    lineNumber: lineIndex === -1 ? null : lineIndex + 1,
    lineDescription: lineIndex === -1 ? null : lines[lineIndex].description || null,
    raisedBy: raiserId && nameRaiser ? people.get(raiserId) || null : null,
    raisedAt: flag.raisedAt,
    rfq: flag.rfq ? idOf(flag.rfq) : null,
    open,
    resolvedBy: flag.resolvedBy ? people.get(idOf(flag.resolvedBy)) || null : null,
    resolvedAt: flag.resolvedAt || null,
    resolution: flag.resolution || null,
    // Only the requester adds detail, and only while the request is going somewhere.
    canSupply: open && live && viewer.isRequester,
    canClose: open && (viewer.isProcurement || (!!raiserId && raiserId === viewer.id))
  };
}

/** What `specFlagView` needs to know about the person looking. */
export function specFlagViewer(user: any, requisition: any) {
  return {
    id: idOf(user?._id),
    isRequester: idOf(requisition.requestedBy) === idOf(user?._id),
    isProcurement: isProcurementUser(user),
    seesSuppliers: isProcurementUser(user) || user?.role === 'admin'
  };
}
