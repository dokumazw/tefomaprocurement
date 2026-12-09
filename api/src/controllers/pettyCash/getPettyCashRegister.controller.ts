import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { PETTY_CASH_STATES, dateKey, isProcurementHead, pettyCashState } from '@fossil/shared';

import { Department, PurchaseRequisition } from '../../models/index.js';
import { escapeRegex } from '../../lib/regex.js';
import { currentBaseCurrency } from '../../tenancy/sbuContext.js';
import { getPettyCashLimitUsd } from '../../services/sbuSettings.service.js';
import { pettyCashView, requisitionCurrency, requisitionEstimate } from '../../services/pettyCash.service.js';

// A cancelled requisition is no longer a petty cash purchase, so the register
// carries the two states a purchase can be in: awaiting its receipt (accepted)
// and recorded (completed).
const STATE_STATUS: Record<string, string> = { awaiting_receipt: 'accepted', recorded: 'completed' };

// The petty cash fields are named one by one so that the receipt's file, which
// only its own endpoint serves, can never ride along with its parent.
const ROW_FIELDS =
  'requisitionNumber title status createdAt department requestedBy currency purchaseRoute ' +
  'pettyCash.markedBy pettyCash.markedAt pettyCash.reason pettyCash.vendorName pettyCash.receiptNumber ' +
  'pettyCash.amount pettyCash.currency pettyCash.purchasedAt pettyCash.purchasedByName ' +
  'pettyCash.receipt.fileName pettyCash.receipt.mimeType pettyCash.recordedBy pettyCash.recordedAt pettyCash.notes ' +
  'items._id items.estimatedTotalPrice items.estimatedUnitPrice items.quantity';
const TOTAL_FIELDS =
  'status currency purchaseRoute pettyCash.amount pettyCash.currency pettyCash.recordedAt ' +
  'items.estimatedTotalPrice items.estimatedUnitPrice items.quantity';

/** The most rows one download carries. */
const EXPORT_LIMIT = 2000;

/** The start of a day in Zimbabwe (UTC+2), where the business counts its days. */
const dayStart = (key: string): Date => new Date(`${key}T00:00:00.000+02:00`);

/**
 * The petty cash register: every requisition bought, or being bought, from
 * petty cash, with what each cost and the totals for whatever is filtered.
 *
 * Filters: `state` (awaiting_receipt, recorded), `department`, `from` and `to`
 * (days, inclusive), and `search`. The dates are the day a recorded purchase
 * was made, and the day one still awaiting its receipt was sent to petty cash.
 * `export=1` returns every matching row for a download rather than one page.
 */
const getPettyCashRegister = async (req: Request, res: Response): Promise<any> => {
  try {
    const { state, department, from, to, search, page = 1, limit = 20 } = req.query as Record<string, any>;
    const exporting = ['1', 'true'].includes(String(req.query.export || ''));

    const everything: any = {
      isDeleted: { $ne: true },
      purchaseRoute: 'petty_cash',
      status: { $in: Object.values(STATE_STATUS) }
    };
    const query: any = { ...everything };

    if ((PETTY_CASH_STATES as readonly string[]).includes(String(state))) {
      query.status = STATE_STATUS[String(state)];
    }

    if (department && mongoose.Types.ObjectId.isValid(String(department))) {
      query.department = new mongoose.Types.ObjectId(String(department));
    }

    const and: any[] = [];
    const fromKey = dateKey(from);
    const toKey = dateKey(to);
    if (fromKey || toKey) {
      const range: any = {};
      if (fromKey) range.$gte = dayStart(fromKey);
      if (toKey) range.$lt = new Date(dayStart(toKey).getTime() + 24 * 3_600_000);
      and.push({
        $or: [
          { status: 'completed', 'pettyCash.purchasedAt': range },
          { status: 'accepted', 'pettyCash.markedAt': range }
        ]
      });
    }

    if (search && String(search).trim()) {
      const pattern = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
      and.push({
        $or: [
          { requisitionNumber: pattern },
          { title: pattern },
          { 'pettyCash.vendorName': pattern },
          { 'pettyCash.receiptNumber': pattern }
        ]
      });
    }
    if (and.length) query.$and = and;

    const pageNum = Math.max(parseInt(String(page), 10) || 1, 1);
    const limitNum = exporting ? EXPORT_LIMIT : Math.min(Math.max(parseInt(String(limit), 10) || 20, 1), 100);

    const [requisitions, forTotals, departmentIds, limitUsd] = await Promise.all([
      PurchaseRequisition.find(query)
        .select(ROW_FIELDS)
        .sort({ 'pettyCash.markedAt': -1, _id: -1 })
        .skip(exporting ? 0 : (pageNum - 1) * limitNum)
        .limit(limitNum)
        .populate({ path: 'department', select: 'name code', options: { lean: true } })
        .populate({ path: 'requestedBy', select: 'firstName lastName', options: { lean: true } })
        .populate({ path: 'pettyCash.markedBy', select: 'firstName lastName', options: { lean: true } })
        .populate({ path: 'pettyCash.recordedBy', select: 'firstName lastName', options: { lean: true } })
        .lean(),
      // The totals cover everything the filters match, not just this page.
      PurchaseRequisition.find(query).select(TOTAL_FIELDS).lean(),
      // The department filter offers every department with a petty cash
      // purchase, whatever else is filtered.
      PurchaseRequisition.distinct('department', everything),
      getPettyCashLimitUsd()
    ]);

    const departments = departmentIds.length
      ? await Department.find({ _id: { $in: departmentIds } }).select('name code').sort({ name: 1 }).lean()
      : [];

    const baseCurrency = currentBaseCurrency();
    const recordedByCurrency = new Map<string, number>();
    const totals = { awaitingCount: 0, awaitingEstimate: 0, recordedCount: 0, recordedEstimate: 0 };
    for (const requisition of forTotals as any[]) {
      const estimate = requisitionEstimate(requisition);
      if (pettyCashState(requisition) === 'recorded') {
        totals.recordedCount += 1;
        totals.recordedEstimate += estimate;
        const currency = String(requisition.pettyCash?.currency || baseCurrency).toUpperCase();
        recordedByCurrency.set(currency, (recordedByCurrency.get(currency) || 0) + (Number(requisition.pettyCash?.amount) || 0));
      } else {
        totals.awaitingCount += 1;
        totals.awaitingEstimate += estimate;
      }
    }
    const round = (value: number) => Math.round(value * 100) / 100;

    const rows = (requisitions as any[]).map((requisition) => ({
      _id: requisition._id,
      requisitionNumber: requisition.requisitionNumber,
      title: requisition.title,
      status: requisition.status,
      createdAt: requisition.createdAt,
      department: requisition.department,
      requestedBy: requisition.requestedBy,
      itemCount: requisition.items?.length || 0,
      estimate: requisitionEstimate(requisition),
      estimateCurrency: requisitionCurrency(requisition),
      purchaseRoute: requisition.purchaseRoute,
      state: pettyCashState(requisition),
      pettyCash: pettyCashView(requisition)
    }));

    const total = forTotals.length;
    res.status(200).json({
      success: true,
      data: rows,
      pagination: {
        page: exporting ? 1 : pageNum,
        limit: limitNum,
        total,
        pages: exporting ? 1 : Math.ceil(total / limitNum) || 1
      },
      totals: {
        awaitingCount: totals.awaitingCount,
        awaitingEstimate: round(totals.awaitingEstimate),
        recordedCount: totals.recordedCount,
        recordedEstimate: round(totals.recordedEstimate),
        recorded: Array.from(recordedByCurrency, ([currency, amount]) => ({ currency, amount: round(amount) })).sort(
          (a, b) => a.currency.localeCompare(b.currency)
        ),
        currency: baseCurrency
      },
      departments,
      limitUsd,
      baseCurrency,
      // Only procurement sends requisitions to petty cash and records purchases.
      canRecord: req.user!.role === 'procurement_officer' || isProcurementHead(req.user)
    });
  } catch (error: any) {
    console.error('Get petty cash register error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export default getPettyCashRegister;
