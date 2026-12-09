import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { text, validateClarificationAnswer } from '@fossil/shared';

import { RFQ } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';
import { notifySupplier } from '../../services/notification.service.js';
import {
  ANSWERING_CLOSED_STATUSES,
  RFQ_NOT_FOUND,
  answeringClosedReason,
  clarificationsForStaff,
  excerpt,
  isAnswered
} from './shared.js';

/**
 * Procurement answers a supplier's question, for every invited supplier
 * (the default) or only for the one who asked. Allowed until the RFQ is
 * awarded or cancelled; an answer already given may be corrected until then.
 */
const answerClarification = async (req: Request, res: Response): Promise<any> => {
  try {
    const { rfqId, clarificationId } = req.params;

    if (!mongoose.isValidObjectId(rfqId)) {
      return res.status(404).json({ success: false, message: RFQ_NOT_FOUND });
    }
    if (!mongoose.isValidObjectId(clarificationId)) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    if (refuseInvalid(res, validateClarificationAnswer(req.body || {}))) return;

    const answer = text(req.body.answer);
    // Shared unless procurement says otherwise.
    const shared = req.body.shared !== false;

    const rfq: any = await RFQ.findOne({ _id: rfqId, isDeleted: false })
      .select('rfqNumber title status invitedSuppliers.supplier clarifications')
      .lean();

    if (!rfq) {
      return res.status(404).json({ success: false, message: RFQ_NOT_FOUND });
    }

    const clarification = (rfq.clarifications || []).find(
      (c: any) => String(c._id) === clarificationId
    );
    if (!clarification) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const closedReason = answeringClosedReason(rfq);
    if (closedReason) {
      return res.status(400).json({ success: false, message: closedReason });
    }

    const correction = isAnswered(clarification);
    const now = new Date();

    // Only this question's answer is written, and only while the RFQ can still
    // be answered at the moment of writing.
    const written = await RFQ.updateOne(
      {
        _id: rfq._id,
        isDeleted: false,
        status: { $nin: [...ANSWERING_CLOSED_STATUSES] },
        'clarifications._id': clarification._id
      },
      {
        $set: {
          'clarifications.$.answer': answer,
          'clarifications.$.answeredBy': req.user!._id,
          'clarifications.$.answeredAt': now,
          'clarifications.$.shared': shared
        }
      },
      { runValidators: true }
    );

    if (!written.matchedCount) {
      return res.status(400).json({
        success: false,
        message: 'This RFQ can no longer be answered'
      });
    }

    const audience = shared ? 'shared with every invited supplier' : 'sent only to the supplier who asked';

    await createAuditLog({
      action: 'update',
      entity: 'RFQ',
      entityId: rfq._id,
      entityLabel: rfq.rfqNumber,
      user: req.user,
      description:
        `${correction ? 'Corrected the answer to' : 'Answered'} a supplier question on RFQ ${rfq.rfqNumber} (${audience})`,
      previousData: correction
        ? { answer: clarification.answer, shared: clarification.shared !== false }
        : undefined,
      newData: {
        clarificationId,
        question: clarification.question,
        answer,
        shared
      },
      req
    });

    // The asker always hears. When shared, so does every other invited
    // supplier, in words that do not say who asked.
    try {
      const base = {
        type: 'rfq_clarification_answered',
        entity: 'RFQ',
        entityId: rfq._id,
        relatedUser: req.user!._id,
        metadata: { rfqNumber: rfq.rfqNumber, clarificationId }
      };
      const about = `RFQ ${rfq.rfqNumber}${rfq.title ? ` (${rfq.title})` : ''}`;

      const notices: Array<Promise<void>> = [
        notifySupplier(clarification.supplier, {
          ...base,
          title: correction ? 'Answer to your question updated' : 'Your question was answered',
          message:
            `Procurement ${correction ? 'updated its answer to' : 'answered'} your question on ${about}: ` +
            `"${excerpt(answer)}"`
        })
      ];

      if (shared) {
        const others = (rfq.invitedSuppliers || [])
          .map((inv: any) => String(inv.supplier))
          .filter((id: string) => id && id !== String(clarification.supplier));

        for (const supplierId of new Set<string>(others)) {
          notices.push(
            notifySupplier(supplierId, {
              ...base,
              title: correction ? 'Clarification updated on an RFQ' : 'New clarification on an RFQ',
              message:
                `Procurement ${correction ? 'updated' : 'published'} a clarification on ${about} ` +
                'in answer to a supplier\'s question. Read it on the RFQ before you quote.'
            })
          );
        }
      }

      await Promise.all(notices);
    } catch (notifyError) {
      console.error('Clarification answer notice failed for RFQ', rfq.rfqNumber, notifyError);
    }

    const fresh: any = await RFQ.findOne({ _id: rfq._id })
      .select('items._id items.description clarifications')
      .populate('clarifications.supplier', 'companyName')
      .populate('clarifications.answeredBy', 'firstName lastName email')
      .lean();
    const data = clarificationsForStaff(fresh || { clarifications: [] }).find(
      (c: any) => c._id === clarificationId
    );

    res.status(200).json({
      success: true,
      message: shared
        ? 'Answer sent to every invited supplier'
        : 'Answer sent to the supplier who asked',
      data
    });
  } catch (error: any) {
    console.error('Answer clarification error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default answerClarification;
