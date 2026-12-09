/**
 * Form validator for recording goods returned to a supplier.
 *
 * Built from the helpers in rules.ts; see that file for the conventions.
 */
import { GOODS_RETURN_METHODS } from '../constants/goodsReturns.js';
import {
  FormErrors,
  TEXT_LIMITS,
  date,
  isBlank,
  lineField,
  maxLength,
  notBefore,
  notFuture,
  number,
  objectId,
  oneOf,
  required,
  text,
  toNumber,
  type FieldErrors
} from './rules.js';

/** Longest text for the fields TEXT_LIMITS has no kind for; the same lengths the GRV's driver block uses. */
export const GOODS_RETURN_TEXT_LIMITS = Object.freeze({
  idNumber: 40,
  vehicle: 30
});

export interface GoodsReturnLineInput {
  /** The delivery line the goods were rejected on. */
  deliveryItem?: unknown;
  quantity?: unknown;
}

export interface GoodsReturnInput {
  /** The day the goods left. */
  returnedAt?: unknown;
  method?: unknown;
  /** Who took the goods: the supplier's driver, or whoever received them at the supplier. */
  takenBy?: { name?: unknown; idNumber?: unknown; vehicleRegistration?: unknown } | null;
  notes?: unknown;
  items?: GoodsReturnLineInput[] | unknown;
}

export interface GoodsReturnContext {
  /**
   * Rejected quantity still on site for each delivery line, by the line's id.
   * Given once the delivery is known; a line may not send back more.
   */
  returnable?: Record<string, number>;
  /** The day the goods arrived; they cannot have gone back before it. */
  receivedOn?: unknown;
  now?: Date;
}

/** A number that can be compared: not blank and not NaN. */
function counted(value: unknown): number | null {
  const n = toNumber(value);
  return n === null || Number.isNaN(n) ? null : n;
}

/** A quantity for a message, without floating-point dust. */
function shown(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function has(map: Record<string, number>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, key);
}

/**
 * Record rejected goods going back to the supplier. A line with no quantity is
 * left out of the return, so the form may send every rejected line; at least
 * one must carry a quantity, and none more than is still on site.
 */
export function validateGoodsReturn(input: GoodsReturnInput, context: GoodsReturnContext = {}): FieldErrors {
  const v = new FormErrors();

  v.add(
    'returnedAt',
    required(input.returnedAt, 'Enter the date the goods went back'),
    date(input.returnedAt, 'Return date'),
    notFuture(input.returnedAt, 'Return date', context.now),
    notBefore(input.returnedAt, context.receivedOn, 'Return date cannot be before the goods arrived')
  );
  v.add(
    'method',
    required(input.method, 'Choose how the goods went back'),
    oneOf(input.method, GOODS_RETURN_METHODS, 'Choose how the goods went back')
  );

  const takenBy: any = input.takenBy && typeof input.takenBy === 'object' ? input.takenBy : {};
  v.add(
    'takenBy.name',
    required(takenBy.name, 'Enter the name of the person who took the goods'),
    maxLength(takenBy.name, TEXT_LIMITS.name, 'Name')
  );
  v.add('takenBy.idNumber', maxLength(takenBy.idNumber, GOODS_RETURN_TEXT_LIMITS.idNumber, 'ID number'));
  v.add(
    'takenBy.vehicleRegistration',
    maxLength(takenBy.vehicleRegistration, GOODS_RETURN_TEXT_LIMITS.vehicle, 'Vehicle registration')
  );
  v.add('notes', maxLength(input.notes, TEXT_LIMITS.long, 'Notes'));

  const items: any[] = Array.isArray(input.items) ? input.items : [];
  if (!items.some((line: any) => (counted(line?.quantity) ?? 0) > 0)) {
    v.add('items', 'Enter the quantity going back on at least one line');
  }

  const totals = new Map<string, { sum: number; lines: number[] }>();
  items.forEach((line: any, i: number) => {
    const l = line && typeof line === 'object' ? line : {};
    const idField = lineField('items', i, 'deliveryItem');
    const qtyField = lineField('items', i, 'quantity');
    v.add(idField, required(l.deliveryItem, 'Choose a rejected line'), objectId(l.deliveryItem, 'Choose a rejected line'));
    v.add(qtyField, number(l.quantity, { label: 'Quantity', min: 0 }));
    if (!context.returnable || isBlank(l.deliveryItem)) return;
    const key = text(l.deliveryItem);
    if (!has(context.returnable, key)) {
      v.add(idField, 'Nothing was rejected on this line');
      return;
    }
    const n = counted(l.quantity);
    if (n === null) return;
    const entry = totals.get(key) || { sum: 0, lines: [] };
    entry.sum += n;
    entry.lines.push(i);
    totals.set(key, entry);
  });

  for (const [key, { sum, lines }] of totals) {
    const left = Math.max(0, context.returnable![key]);
    if (sum > left + 1e-9) {
      const message = left > 0 ? `Only ${shown(left)} still to go back on this line` : 'Everything rejected on this line has already gone back';
      for (const i of lines) v.add(lineField('items', i, 'quantity'), message);
    }
  }

  return v.errors;
}
