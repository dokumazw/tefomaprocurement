import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { text, validateClarificationQuestion } from '@fossil/shared';

import { PurchaseRequisition, RFQ, SupplierProfile, User } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { createNotifications } from '../../services/notification.service.js';
import { raiseSpecFlag } from '../../services/specFlag.service.js';
import {
  MAX_QUESTIONS_PER_SUPPLIER,
  RFQ_NOT_INVITED,
  askingClosedReason,
  clarificationsForSupplier,
  excerpt
} from './shared.js';

/**
 * The requisition line an RFQ line was raised from, when it can be told: RFQ
 * lines carry no reference back, so the match is on the description, and only
 * a single match counts.
 */
async function requisitionLineFor(requisitionId: unknown, rfqLine: any): Promise<string | undefined> {
  const wanted = text(rfqLine?.description).toLowerCase();
  if (!wanted) return undefined;
  const requisition: any = await PurchaseRequisition.findById(requisitionId)
    .select('items._id items.description')
    .lean();
  const matches = (requisition?.items || []).filter(
    (item: any) => text(item.description).toLowerCase() === wanted
  );
  return matches.length === 1 ? String(matches[0]._id) : undefined;
}

/**
 * An invited supplier asks procurement a question about an RFQ. Allowed while
 * the RFQ is open and before its deadline; a supplier may ask more than once.
 */
const askClarification = async (req: Request, res: Response): Promise<any> => {
  try {
    const { rfqId } = req.params;

    const profile: any = await SupplierProfile.findOne({ user: req.user!._id })
      .select('_id companyName')
      .lean();
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Supplier profile not found' });
    }

    if (!mongoose.isValidObjectId(rfqId)) {
      return res.status(404).json({ success: false, message: RFQ_NOT_INVITED });
    }

    if (refuseInvalid(res, validateClarificationQuestion(req.body || {}))) return;

    const topic = req.body.topic;
    const question = text(req.body.question);
    const rfqLineId = text(req.body.rfqLineId) || null;

    const rfq: any = await RFQ.findOne({
      _id: rfqId,
      isDeleted: false,
      'invitedSuppliers.supplier': profile._id,
      status: { $ne: 'draft' }
    })
      .select(
        'rfqNumber title status submissionDeadline createdBy purchaseRequisition ' +
          'items._id items.description clarifications.supplier'
      )
      .lean();

    if (!rfq) {
      return res.status(404).json({ success: false, message: RFQ_NOT_INVITED });
    }

    const closedReason = askingClosedReason(rfq);
    if (closedReason) {
      return res.status(400).json({ success: false, message: closedReason });
    }

    const rfqLine = rfqLineId
      ? (rfq.items || []).find((item: any) => String(item._id) === rfqLineId)
      : null;
    if (rfqLineId && !rfqLine) {
      const message = 'Choose an item from this RFQ';
      return res.status(400).json({ success: false, message, errors: { rfqLineId: message } });
    }

    const alreadyAsked = (rfq.clarifications || []).filter(
      (c: any) => String(c.supplier) === String(profile._id)
    ).length;
    if (alreadyAsked >= MAX_QUESTIONS_PER_SUPPLIER) {
      return res.status(400).json({
        success: false,
        message: `You have reached the limit of ${MAX_QUESTIONS_PER_SUPPLIER} questions on this RFQ`
      });
    }

    const now = new Date();
    const clarification = {
      _id: new mongoose.Types.ObjectId(),
      supplier: profile._id,
      askedBy: req.user!._id,
      topic,
      ...(rfqLineId ? { rfqLineId: new mongoose.Types.ObjectId(rfqLineId) } : {}),
      question,
      askedAt: now,
      shared: true
    };

    // Only the question is added, and only if the RFQ is still taking them at
    // the moment of writing: a close or a deadline that lands between the read
    // above and this write wins.
    const written = await RFQ.updateOne(
      {
        _id: rfq._id,
        isDeleted: false,
        status: 'open',
        submissionDeadline: { $gt: now },
        'invitedSuppliers.supplier': profile._id
      },
      { $push: { clarifications: clarification } },
      { runValidators: true }
    );

    if (!written.modifiedCount) {
      return res.status(400).json({
        success: false,
        message: 'This RFQ is no longer open, so questions can no longer be asked'
      });
    }

    await createAuditLog({
      action: 'create',
      entity: 'RFQ',
      entityId: rfq._id,
      entityLabel: rfq.rfqNumber,
      user: req.user,
      description: `${profile.companyName || 'A supplier'} asked a question on RFQ ${rfq.rfqNumber}`,
      newData: {
        clarificationId: String(clarification._id),
        topic,
        rfqLine: rfqLine?.description,
        question
      },
      req
    });

    // The RFQ's creator and every procurement officer hear about it.
    try {
      const recipients = await User.find({
        $or: [{ role: 'procurement_officer' }, { _id: rfq.createdBy }],
        status: 'active',
        isDeleted: false
      }).select('_id');

      if (recipients.length) {
        await createNotifications(recipients, {
          type: 'rfq_clarification_asked',
          title: 'Supplier question on an RFQ',
          message:
            `${profile.companyName || 'A supplier'} asked a question on RFQ ${rfq.rfqNumber}` +
            `${rfq.title ? ` (${rfq.title})` : ''}: "${excerpt(question)}"`,
          entity: 'RFQ',
          entityId: rfq._id,
          relatedUser: req.user!._id,
          metadata: {
            rfqNumber: rfq.rfqNumber,
            clarificationId: String(clarification._id),
            topic
          }
        });
      }
    } catch (notifyError) {
      console.error('Clarification notice failed for RFQ', rfq.rfqNumber, notifyError);
    }

    // A question about the specification means the request did not say enough
    // for a supplier to quote: flag the requisition so the requester is asked.
    // The flag service never throws, and a flag that cannot be raised must not
    // fail the question.
    if (topic === 'specification' && rfq.purchaseRequisition) {
      try {
        const lineId = rfqLine
          ? await requisitionLineFor(rfq.purchaseRequisition, rfqLine)
          : undefined;
        await raiseSpecFlag({
          requisitionId: rfq.purchaseRequisition,
          source: 'supplier_query',
          reason: question,
          ...(lineId ? { lineId } : {}),
          rfqId: rfq._id,
          clarificationId: clarification._id
        });
      } catch (flagError) {
        console.error('Specification flag failed for RFQ', rfq.rfqNumber, flagError);
      }
    }

    const [mine] = clarificationsForSupplier(
      { items: rfq.items, clarifications: [clarification] },
      profile._id
    );

    res.status(201).json({
      success: true,
      message: 'Your question has been sent to procurement',
      data: mine
    });
  } catch (error: any) {
    console.error('Ask clarification error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default askClarification;
