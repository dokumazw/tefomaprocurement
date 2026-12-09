/**
 * Set one SBU's approval limit and the branding printed on its documents.
 *
 *   npm run sbu:settings -- --code KHAYAH_CEMENT --coo-threshold-usd 10000
 *   npm run sbu:settings -- --code MANGETHE --legal-name "Mangethe (Pty) Ltd" \
 *     --address "12 Main Rd, Durban" --vat 4123456789 --logo-url https://.../mangethe.png
 *   npm run sbu:settings -- --code DOKUMA --reminder-days 3 --auto-cancel-days 14 \
 *     --cancel-warning-days 2 --petty-cash-limit-usd 200
 *   npm run sbu:settings -- --list
 *
 * Only the flags given are changed. Group-level, like the FX rates: an SBU's
 * own admin must not be able to raise the limit their COO sign-off depends on.
 * The logo must be a PNG or JPEG reachable over HTTPS for it to print.
 *
 * Requisitions waiting for their department head: a reminder after
 * --reminder-days, a final warning --cancel-warning-days before the
 * cancellation, and cancellation after --auto-cancel-days (0 turns warnings
 * and cancellation off). Give `default` to any of these, or to
 * --petty-cash-limit-usd, to drop the unit's own value: the deadlines then
 * follow the group defaults and the petty cash limit is unset.
 */
import mongoose from 'mongoose';
import { loadEnvFiles } from '../config/loadEnv.js';

loadEnvFiles();

import Sbu, { type ISbu } from '../models/Sbu.model.js';
import { platformDbName } from '../tenancy/connections.js';
import {
  REQUISITION_AUTO_CANCEL_DAYS,
  REQUISITION_CANCEL_WARNING_DAYS,
  REQUISITION_REMINDER_DAYS
} from '@fossil/shared';

function arg(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : null;
}

/** A number of days: the unit's own value, or the group default marked as such. */
function own(value: number | undefined | null, fallback: number): string {
  return typeof value === 'number' ? `${value}d` : `${fallback}d (default)`;
}

function deadlines(sbu: ISbu): string {
  const p: any = sbu.approvalPolicy || {};
  const cancel = typeof p.requisitionAutoCancelDays === 'number' ? p.requisitionAutoCancelDays : REQUISITION_AUTO_CANCEL_DAYS;
  const petty = typeof p.pettyCashLimitUsd === 'number' ? `USD ${p.pettyCashLimitUsd.toLocaleString('en-US')}` : 'not set';
  const remind = `remind after ${own(p.requisitionReminderDays, REQUISITION_REMINDER_DAYS)}`;
  const cancelling =
    cancel === 0
      ? 'never cancelled'
      : `warn ${own(p.requisitionCancelWarningDays, REQUISITION_CANCEL_WARNING_DAYS)} before, cancel after ${own(p.requisitionAutoCancelDays, REQUISITION_AUTO_CANCEL_DAYS)}`;
  return `    Waiting on dept head: ${remind}, ${cancelling}.  Petty cash limit ${petty}`;
}

/**
 * Reads a whole-number day flag. Returns undefined when the flag is absent,
 * null for `default` (drop the unit's value), or the number.
 */
function dayFlag(name: string, min: number): number | null | undefined {
  const raw = arg(name);
  if (raw === null) return undefined;
  if (raw.toLowerCase() === 'default') return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`--${name} must be a whole number of days, at least ${min}, or "default"`);
  }
  return value;
}

function describe(sbu: ISbu): string {
  const b = sbu.branding || {};
  return [
    `${sbu.code.padEnd(16)} ${sbu.baseCurrency}  COO ≥ USD ${(sbu.approvalPolicy?.cooThresholdUsd ?? 5000).toLocaleString('en-US')}`,
    deadlines(sbu),
    `    ${b.legalName || sbu.name}${b.vatNumber ? `  VAT ${b.vatNumber}` : ''}${b.logoUrl ? '  [logo]' : ''}`,
    b.address ? `    ${b.address}` : ''
  ].filter(Boolean).join('\n');
}

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(uri);
  console.log(`Registry : ${platformDbName()}\n`);

  if (process.argv.includes('--list')) {
    for (const sbu of await Sbu.find({}).sort({ code: 1 })) console.log(describe(sbu));
    await mongoose.disconnect();
    return;
  }

  const code = arg('code')?.toUpperCase();
  if (!code) throw new Error('--code is required, e.g. --code KHAYAH_CEMENT');
  const sbu = await Sbu.findOne({ code });
  if (!sbu) throw new Error(`Not in the registry: ${code}`);

  const threshold = arg('coo-threshold-usd');
  if (threshold !== null) {
    const value = Number(threshold);
    if (!Number.isFinite(value) || value < 0) throw new Error('--coo-threshold-usd must be a non-negative number');
    sbu.set('approvalPolicy.cooThresholdUsd', value);
  }

  const dayFlags: Array<[string, string, number]> = [
    ['reminder-days', 'requisitionReminderDays', 1],
    ['auto-cancel-days', 'requisitionAutoCancelDays', 0],
    ['cancel-warning-days', 'requisitionCancelWarningDays', 0]
  ];
  for (const [flag, field, min] of dayFlags) {
    const value = dayFlag(flag, min);
    if (value === undefined) continue;
    if (value === null) sbu.set(`approvalPolicy.${field}`, undefined);
    else sbu.set(`approvalPolicy.${field}`, value);
  }

  const pettyCash = arg('petty-cash-limit-usd');
  if (pettyCash !== null) {
    if (pettyCash.toLowerCase() === 'default') {
      sbu.set('approvalPolicy.pettyCashLimitUsd', undefined);
    } else {
      const value = Number(pettyCash);
      if (!Number.isFinite(value) || value < 0) {
        throw new Error('--petty-cash-limit-usd must be a non-negative number, or "default"');
      }
      sbu.set('approvalPolicy.pettyCashLimitUsd', value);
    }
  }

  const brandingFlags: Array<[string, keyof ISbu['branding']]> = [
    ['legal-name', 'legalName'],
    ['address', 'address'],
    ['vat', 'vatNumber'],
    ['logo-url', 'logoUrl']
  ];
  for (const [flag, field] of brandingFlags) {
    const value = arg(flag);
    if (value !== null) sbu.set(`branding.${field}`, value);
  }

  await sbu.save();
  console.log(describe(sbu));
  console.log('\nSaved. Running servers pick this up within the registry cache window (60s).');
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Setting SBU settings failed:', error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
