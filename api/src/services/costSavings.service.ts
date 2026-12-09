import { PurchaseOrder, Quotation, RFQ } from '../models/index.js';
import { currentBaseCurrency } from '../tenancy/sbuContext.js';
import { unitsPerUsd } from './fx.service.js';

/**
 * Cost savings on approved purchase orders.
 *
 * For every line ordered, the saving is what the suppliers first asked for
 * that RFQ line, on average, less what the order pays for it. It comes from
 * two places, reported separately and adding up to the total:
 *  - competition: the average opening price less the winner's own opening price;
 *  - negotiation: the winner's opening price less the price ordered, which is
 *    where a revision round brought the price down.
 *
 * "Opening price" is each supplier's first quotation on the RFQ, found by
 * following a revision back to the quotation it replaced. A supplier whose
 * quotation procurement rejected is left out: a rejected bid was not a price
 * the company could have taken. Prices are compared as payable (VAT added to a
 * line quoted without it, as the quotation's own totals do), and only against
 * bids in the order's currency, since prices in different currencies are not
 * comparable. Each order's figures are then converted to the business unit's
 * base currency so they can be added up.
 */

/** Orders that have cleared approval: the money is committed. */
const COMMITTED_PO_STATUSES = ['approved', 'issued', 'partially_received', 'completed'];
/** A supplier's standing offer on an RFQ. Losing bids keep these statuses after an award. */
const STANDING_QUOTE_STATUSES = ['submitted', 'under_review', 'accepted', 'revision_requested'];
/** Loaded as well, to find each supplier's opening price. */
const REPLACED_QUOTE_STATUS = 'superseded';

const VAT_RATE = 0.15;
/** Zimbabwe time, UTC+2 with no daylight saving, so months and years turn over at local midnight. */
const ZIMBABWE_OFFSET_MS = 2 * 60 * 60 * 1000;
const TOP_ORDERS = 5;

export interface SavingsTotals {
  /** Orders with at least one line that could be compared. */
  orders: number;
  /** What those lines cost as ordered. */
  ordered: number;
  /** What they would have cost at the average opening price. */
  baseline: number;
  saving: number;
  competition: number;
  negotiation: number;
  /** saving as a share of baseline, to one decimal place. */
  percent: number;
}

export interface OrderSaving {
  id: string;
  poNumber: string;
  supplier: string;
  ordered: number;
  saving: number;
  percent: number;
  date: Date;
}

export interface CostSavings {
  currency: string;
  thisMonth: SavingsTotals;
  thisYear: SavingsTotals;
  allTime: SavingsTotals;
  /** This year's orders that saved the most. */
  topOrders: OrderSaving[];
  /** Orders left out because no exchange rate converts their currency. */
  unconvertedOrders: number;
}

const idStr = (v: any): string => (v?._id ? String(v._id) : v ? String(v) : '');
const norm = (s: unknown) => String(s ?? '').toLowerCase().trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const payable = (unitPrice: number, vatIncluded?: boolean) => unitPrice * (vatIncluded ? 1 : 1 + VAT_RATE);

/** Midnight in Zimbabwe on the first of this month and of this year, as instants. */
function periodStarts(now = new Date()) {
  const local = new Date(now.getTime() + ZIMBABWE_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    month: new Date(Date.UTC(y, m, 1) - ZIMBABWE_OFFSET_MS),
    year: new Date(Date.UTC(y, 0, 1) - ZIMBABWE_OFFSET_MS)
  };
}

/** The RFQ line a quotation line answers: by id, or by description for quotes made before lines had ids. */
function lineKeyOf(quoteLine: any, rfq: any): string {
  const key = idStr(quoteLine.rfqLineId);
  if (key && rfq.lineIds.has(key)) return key;
  return rfq.lineIdByDescription.get(norm(quoteLine.description)) ?? '';
}

interface Bid {
  supplierId: string;
  currency: string;
  /** Payable unit price on the supplier's opening quotation. */
  openingUnit: number;
}

interface RfqBids {
  /** RFQ line id → one bid per supplier. */
  byLine: Map<string, Bid[]>;
}

/**
 * Per RFQ line, each supplier's opening price: their first quotation, reached
 * by following revisions back from the offer that still stands.
 */
function collectOpeningBids(rfq: any, quotes: any[]): RfqBids {
  const byId = new Map(quotes.map((q) => [idStr(q._id), q]));

  // One standing offer per supplier; if a supplier somehow has two, the later one.
  const standingBySupplier = new Map<string, any>();
  for (const q of quotes) {
    if (!STANDING_QUOTE_STATUSES.includes(q.status)) continue;
    const supplierId = idStr(q.supplier);
    const prior = standingBySupplier.get(supplierId);
    if (!prior || new Date(q.createdAt) > new Date(prior.createdAt)) standingBySupplier.set(supplierId, q);
  }

  const byLine = new Map<string, Bid[]>();
  for (const [supplierId, standing] of standingBySupplier) {
    let opening = standing;
    for (let depth = 0; depth < 20 && opening.revisionOf; depth += 1) {
      const earlier = byId.get(idStr(opening.revisionOf));
      if (!earlier) break;
      opening = earlier;
    }

    const openingLines = new Map<string, any>();
    for (const line of opening.items || []) {
      const key = lineKeyOf(line, rfq);
      if (key && !openingLines.has(key)) openingLines.set(key, line);
    }
    for (const line of standing.items || []) {
      const key = lineKeyOf(line, rfq);
      if (!key) continue;
      // A line first priced in a revision has no earlier price; its revised one is its opening.
      const first = openingLines.get(key);
      const priced = first && Number(first.unitPrice) > 0 ? first : line;
      const source = priced === first ? opening : standing;
      const unitPrice = Number(priced.unitPrice);
      if (!(unitPrice > 0)) continue;
      const bids = byLine.get(key) ?? [];
      if (bids.some((b) => b.supplierId === supplierId)) continue;
      bids.push({ supplierId, currency: source.currency, openingUnit: payable(unitPrice, priced.vatIncluded) });
      byLine.set(key, bids);
    }
  }
  return { byLine };
}

interface OrderedLine {
  key: string;
  /** Payable unit price on the order. */
  unit: number;
  quantity: number;
}

/**
 * The lines an order pays for, each tied to its RFQ line. A split-award order
 * is recorded line by line on the RFQ; an order for a whole quotation copied
 * the quotation's lines in order, and order lines are never edited after.
 */
function orderedLines(po: any, rfq: any, winningQuote: any): OrderedLine[] {
  const quoteLineByKey = new Map<string, any>();
  for (const line of winningQuote?.items || []) {
    const key = lineKeyOf(line, rfq);
    if (key && !quoteLineByKey.has(key)) quoteLineByKey.set(key, line);
  }

  const awarded = (rfq.lineAwards || []).filter((la: any) => idStr(la.purchaseOrder) === idStr(po._id));
  if (awarded.length) {
    return awarded.flatMap((la: any) => {
      const key = idStr(la.rfqLineId);
      const quoteLine = quoteLineByKey.get(key);
      const unitPrice = Number(la.awardedUnitPrice ?? quoteLine?.unitPrice ?? 0);
      const quantity = Number(la.quantity ?? quoteLine?.quantity ?? 0);
      if (!key || !(unitPrice > 0) || !(quantity > 0)) return [];
      return [{ key, unit: payable(unitPrice, quoteLine?.vatIncluded), quantity }];
    });
  }

  const quoteLines: any[] = winningQuote?.items || [];
  return (po.items || []).flatMap((item: any, index: number) => {
    // Same position on the quotation, checked by description; else the first line that matches.
    const atIndex = quoteLines[index];
    const quoteLine =
      atIndex && norm(atIndex.description) === norm(item.description)
        ? atIndex
        : quoteLines.find((ql) => norm(ql.description) === norm(item.description));
    const key = quoteLine ? lineKeyOf(quoteLine, rfq) : rfq.lineIdByDescription.get(norm(item.description)) ?? '';
    const unitPrice = Number(item.unitPrice);
    const quantity = Number(item.quantity);
    if (!key || !(unitPrice > 0) || !(quantity > 0)) return [];
    return [{ key, unit: payable(unitPrice, quoteLine?.vatIncluded), quantity }];
  });
}

interface OrderFigures {
  ordered: number;
  baseline: number;
  competition: number;
  negotiation: number;
}

/** One order's figures, in the order's own currency. Null when no line could be compared. */
function orderFigures(po: any, rfq: any, bids: RfqBids, winningQuote: any): OrderFigures | null {
  const lines = orderedLines(po, rfq, winningQuote);
  if (!lines.length) return null;

  const winnerId = idStr(po.supplier);
  const figures: OrderFigures = { ordered: 0, baseline: 0, competition: 0, negotiation: 0 };
  for (const line of lines) {
    const comparable = (bids.byLine.get(line.key) ?? []).filter((b) => b.currency === po.currency);
    const winnerBid = comparable.find((b) => b.supplierId === winnerId);
    const winnerOpening = winnerBid ? winnerBid.openingUnit : line.unit;
    const prices = comparable.map((b) => b.openingUnit);
    if (!winnerBid) prices.push(winnerOpening);
    const average = prices.reduce((sum, p) => sum + p, 0) / prices.length;

    figures.ordered += line.unit * line.quantity;
    figures.baseline += average * line.quantity;
    figures.competition += (average - winnerOpening) * line.quantity;
    figures.negotiation += (winnerOpening - line.unit) * line.quantity;
  }
  return figures;
}

function emptyTotals(): SavingsTotals {
  return { orders: 0, ordered: 0, baseline: 0, saving: 0, competition: 0, negotiation: 0, percent: 0 };
}

function addTo(totals: SavingsTotals, f: OrderFigures) {
  totals.orders += 1;
  totals.ordered += f.ordered;
  totals.baseline += f.baseline;
  totals.competition += f.competition;
  totals.negotiation += f.negotiation;
}

function finish(totals: SavingsTotals): SavingsTotals {
  const saving = totals.competition + totals.negotiation;
  return {
    orders: totals.orders,
    ordered: round2(totals.ordered),
    baseline: round2(totals.baseline),
    saving: round2(saving),
    competition: round2(totals.competition),
    negotiation: round2(totals.negotiation),
    percent: totals.baseline > 0 ? Math.round((saving / totals.baseline) * 1000) / 10 : 0
  };
}

/** What summariseCostSavings works from: plain records, as the loader reads them. */
export interface SavingsInput {
  /** Committed orders, supplier populated with companyName. */
  orders: any[];
  rfqs: any[];
  /** Standing and superseded quotations on those RFQs. */
  quotes: any[];
  /** RFQ of each order that does not record one, by quotation id. */
  rfqOfQuotation?: Map<string, string>;
  baseCurrency: string;
  /** Units per USD for the base currency and each order currency without its own rate; null when unknown. */
  unitsPerUsd: Map<string, number | null>;
  now?: Date;
}

/** The cost savings in records already loaded. No database access, so it can be checked with fixtures. */
export function summariseCostSavings(input: SavingsInput): CostSavings {
  const { orders, rfqs, quotes, baseCurrency } = input;
  const starts = periodStarts(input.now ?? new Date());
  const rfqOfQuotation = input.rfqOfQuotation ?? new Map<string, string>();
  const rfqIdOf = (po: any) => idStr(po.rfq) || rfqOfQuotation.get(idStr(po.quotation)) || '';

  const rfqById = new Map<string, any>();
  for (const rfq of rfqs) {
    const lineIds = new Set<string>();
    const descriptionCounts = new Map<string, number>();
    const lineIdByDescription = new Map<string, string>();
    for (const line of rfq.items || []) {
      lineIds.add(idStr(line._id));
      const d = norm(line.description);
      descriptionCounts.set(d, (descriptionCounts.get(d) ?? 0) + 1);
      lineIdByDescription.set(d, idStr(line._id));
    }
    // A description shared by two lines cannot say which one it means.
    for (const [d, n] of descriptionCounts) if (n > 1) lineIdByDescription.delete(d);
    rfqById.set(idStr(rfq._id), { ...rfq, lineIds, lineIdByDescription });
  }

  const quotesByRfq = new Map<string, any[]>();
  const quoteById = new Map<string, any>();
  for (const q of quotes) {
    const key = idStr(q.rfq);
    const list = quotesByRfq.get(key) ?? [];
    list.push(q);
    quotesByRfq.set(key, list);
    quoteById.set(idStr(q._id), q);
  }
  const bidsByRfq = new Map<string, RfqBids>();
  for (const [rfqId, rfq] of rfqById) bidsByRfq.set(rfqId, collectOpeningBids(rfq, quotesByRfq.get(rfqId) ?? []));

  const baseRate = input.unitsPerUsd.get(baseCurrency) ?? null;
  const thisMonth = emptyTotals();
  const thisYear = emptyTotals();
  const allTime = emptyTotals();
  const yearOrders: OrderSaving[] = [];
  let unconvertedOrders = 0;

  for (const po of orders) {
    const rfqId = rfqIdOf(po);
    const rfq = rfqById.get(rfqId);
    if (!rfq) continue;
    const figures = orderFigures(po, rfq, bidsByRfq.get(rfqId)!, quoteById.get(idStr(po.quotation)));
    if (!figures) continue;

    // Converted at the order's own recorded rate where it has one.
    const currency = String(po.currency || baseCurrency).toUpperCase();
    let factor = 1;
    if (currency !== baseCurrency) {
      const orderRate = Number(po.fxRateToUsd) > 0 ? Number(po.fxRateToUsd) : input.unitsPerUsd.get(currency) ?? null;
      if (!orderRate || !baseRate) {
        unconvertedOrders += 1;
        continue;
      }
      factor = baseRate / orderRate;
    }
    const inBase: OrderFigures = {
      ordered: figures.ordered * factor,
      baseline: figures.baseline * factor,
      competition: figures.competition * factor,
      negotiation: figures.negotiation * factor
    };

    const created = new Date(po.createdAt);
    addTo(allTime, inBase);
    if (created >= starts.year) {
      addTo(thisYear, inBase);
      const saving = inBase.competition + inBase.negotiation;
      yearOrders.push({
        id: idStr(po._id),
        poNumber: po.poNumber,
        supplier: po.supplier?.companyName ?? '',
        ordered: round2(inBase.ordered),
        saving: round2(saving),
        percent: inBase.baseline > 0 ? Math.round((saving / inBase.baseline) * 1000) / 10 : 0,
        date: created
      });
    }
    if (created >= starts.month) addTo(thisMonth, inBase);
  }

  const topOrders = yearOrders
    .filter((o) => o.saving > 0)
    .sort((a, b) => b.saving - a.saving)
    .slice(0, TOP_ORDERS);

  return {
    currency: baseCurrency,
    thisMonth: finish(thisMonth),
    thisYear: finish(thisYear),
    allTime: finish(allTime),
    topOrders,
    unconvertedOrders
  };
}

/** The unit's cost savings: loads the committed orders and their quotations, then sums them up. */
export async function computeCostSavings(now = new Date()): Promise<CostSavings> {
  const baseCurrency = currentBaseCurrency();

  const orders: any[] = await PurchaseOrder.find({
    status: { $in: COMMITTED_PO_STATUSES },
    isDeleted: false
  })
    .select('poNumber rfq quotation supplier currency fxRateToUsd createdAt items.description items.quantity items.unitPrice')
    .populate('supplier', 'companyName')
    .lean();

  // An order made before orders recorded their RFQ still has its quotation's.
  const quotationIdsWithoutRfq = orders.filter((po) => !po.rfq && po.quotation).map((po) => po.quotation);
  const rfqOfQuotation = new Map<string, string>();
  if (quotationIdsWithoutRfq.length) {
    const rows: any[] = await Quotation.find({ _id: { $in: quotationIdsWithoutRfq } }).select('rfq').lean();
    for (const row of rows) rfqOfQuotation.set(idStr(row._id), idStr(row.rfq));
  }

  const rfqIds = [
    ...new Set(orders.map((po) => idStr(po.rfq) || rfqOfQuotation.get(idStr(po.quotation)) || '').filter(Boolean))
  ];
  const [rfqs, quotes]: [any[], any[]] = await Promise.all([
    RFQ.find({ _id: { $in: rfqIds } })
      .select('items._id items.description lineAwards.rfqLineId lineAwards.purchaseOrder lineAwards.awardedUnitPrice lineAwards.quantity')
      .lean(),
    // Prices only: line photos can run to megabytes and are not needed here.
    Quotation.find({
      rfq: { $in: rfqIds },
      isDeleted: false,
      status: { $in: [...STANDING_QUOTE_STATUSES, REPLACED_QUOTE_STATUS] }
    })
      .select('rfq supplier currency status revisionOf createdAt items.rfqLineId items.description items.unitPrice items.quantity items.vatIncluded')
      .lean()
  ]);

  // Rates for the base currency, and for any other order currency the order did not record a rate for.
  const currencies = new Set<string>();
  for (const po of orders) {
    const currency = String(po.currency || baseCurrency).toUpperCase();
    if (currency !== baseCurrency) {
      currencies.add(baseCurrency);
      if (!(Number(po.fxRateToUsd) > 0)) currencies.add(currency);
    }
  }
  const rates = new Map<string, number | null>();
  await Promise.all([...currencies].map(async (c) => rates.set(c, await unitsPerUsd(c))));

  return summariseCostSavings({ orders, rfqs, quotes, rfqOfQuotation, baseCurrency, unitsPerUsd: rates, now });
}
