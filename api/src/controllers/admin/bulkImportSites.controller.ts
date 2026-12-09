import type { Request, Response } from 'express';
import { SITE_IMPORT_YES, validateSiteImport } from '@fossil/shared';
import { Site } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { refuseInvalid } from '../../lib/validation.js';

interface RowResult {
  /** The row in the sheet: the header is row 1. */
  row: number;
  code: string;
  name: string;
  status: 'created' | 'updated' | 'unchanged' | 'failed';
  message?: string;
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim());

/** Yes, No, or undefined when the cell was left blank. */
function hasStoreOf(value: unknown): boolean | undefined {
  const v = text(value).toLowerCase();
  return v ? SITE_IMPORT_YES.includes(v) : undefined;
}

/**
 * Upload sites from a parsed spreadsheet.
 * Body: { sites: [{ code, name, city?, province?, hasStore? }] }
 *
 * A code already in use has its name and details brought up to date; a new
 * code is added as a site. The sheet is checked first and refused whole if a
 * row is wrong, naming each row's fields, so nothing half-uploads. Nothing is
 * ever removed: a site missing from the sheet is left as it is.
 */
const bulkImportSites = async (req: Request, res: Response): Promise<any> => {
  try {
    if (refuseInvalid(res, validateSiteImport(req.body))) return;

    const rows: any[] = req.body.sites;
    const codes = rows.map((row) => text(row.code).toUpperCase());
    // Deleted sites too: a code stays unique after its site is deleted.
    const existing = new Map<string, any>((await Site.find({ code: { $in: codes } })).map((site: any) => [site.code, site]));

    const results: RowResult[] = [];
    for (let i = 0; i < rows.length; i++) {
      const code = codes[i];
      const name = text(rows[i].name);
      const city = text(rows[i].city);
      const province = text(rows[i].province);
      const hasStore = hasStoreOf(rows[i].hasStore);
      const result: RowResult = { row: i + 2, code, name, status: 'unchanged' };

      try {
        const site = existing.get(code);
        if (!site) {
          const created = await Site.create({
            code,
            name,
            type: 'site',
            // A site holds stock only when the sheet says so.
            hasLocalStore: hasStore === true,
            status: 'active',
            ...(city || province ? { address: { city: city || undefined, province: province || undefined } } : {})
          });
          existing.set(code, created);
          result.status = 'created';
        } else {
          let changed = false;
          if (site.isDeleted) {
            site.isDeleted = false;
            site.status = 'active';
            changed = true;
            result.message = 'This code had been deleted; the site is in use again';
          }
          if (site.name !== name) {
            site.name = name;
            changed = true;
          }
          // Blank cells leave what is already recorded alone.
          if (city && site.address?.city !== city) {
            site.set('address.city', city);
            changed = true;
          }
          if (province && site.address?.province !== province) {
            site.set('address.province', province);
            changed = true;
          }
          if (hasStore !== undefined && site.hasLocalStore !== hasStore) {
            site.hasLocalStore = hasStore;
            changed = true;
          }
          if (changed) {
            await site.save();
            result.status = 'updated';
          }
        }
      } catch (err: any) {
        result.status = 'failed';
        result.message = err?.message || 'Could not save this site';
      }
      results.push(result);
    }

    const count = (status: RowResult['status']) => results.filter((r) => r.status === status).length;
    const summary = {
      total: rows.length,
      created: count('created'),
      updated: count('updated'),
      unchanged: count('unchanged'),
      failed: count('failed')
    };

    await createAuditLog({
      action: 'upload',
      entity: 'Site',
      user: req.user,
      description: `Site upload: ${summary.created} added, ${summary.updated} updated, ${summary.unchanged} unchanged, ${summary.failed} failed`,
      newData: summary,
      req
    });

    const parts = [
      `${summary.created} added`,
      `${summary.updated} updated`,
      ...(summary.unchanged ? [`${summary.unchanged} already up to date`] : []),
      ...(summary.failed ? [`${summary.failed} failed`] : [])
    ];
    res.status(200).json({ success: true, message: `Upload complete: ${parts.join(', ')}`, summary, results });
  } catch (error: any) {
    console.error('Bulk import sites error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

export default bulkImportSites;
