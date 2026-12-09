import type { Request, Response } from 'express';

import { RFQ } from '../../models/index.js';
import { ANSWERING_CLOSED_STATUSES } from './shared.js';

/**
 * The RFQs with supplier questions still waiting for an answer, and how many
 * each has. Counts only RFQs that can still be answered (not awarded, not
 * cancelled). Feeds the marker on the RFQ list.
 */
const getUnansweredClarifications = async (_req: Request, res: Response): Promise<any> => {
  try {
    const rows: any[] = await RFQ.aggregate([
      {
        $match: {
          isDeleted: false,
          status: { $nin: ['draft', ...ANSWERING_CLOSED_STATUSES] },
          'clarifications.0': { $exists: true }
        }
      },
      {
        $project: {
          rfqNumber: 1,
          title: 1,
          status: 1,
          submissionDeadline: 1,
          unanswered: {
            $size: {
              $filter: {
                input: '$clarifications',
                as: 'c',
                cond: { $eq: [{ $ifNull: ['$$c.answeredAt', null] }, null] }
              }
            }
          },
          oldestAskedAt: {
            $min: {
              $map: {
                input: {
                  $filter: {
                    input: '$clarifications',
                    as: 'c',
                    cond: { $eq: [{ $ifNull: ['$$c.answeredAt', null] }, null] }
                  }
                },
                as: 'c',
                in: '$$c.askedAt'
              }
            }
          }
        }
      },
      { $match: { unanswered: { $gt: 0 } } },
      // Longest-waiting first.
      { $sort: { oldestAskedAt: 1 } }
    ]);

    const byRfq: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      byRfq[String(row._id)] = row.unanswered;
      total += row.unanswered;
    }

    res.status(200).json({
      success: true,
      data: {
        total,
        byRfq,
        rfqs: rows.map((row) => ({
          _id: String(row._id),
          rfqNumber: row.rfqNumber,
          title: row.title,
          status: row.status,
          submissionDeadline: row.submissionDeadline,
          unanswered: row.unanswered,
          oldestAskedAt: row.oldestAskedAt
        }))
      }
    });
  } catch (error: any) {
    console.error('Get unanswered clarifications error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getUnansweredClarifications;
