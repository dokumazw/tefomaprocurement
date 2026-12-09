/**
 * Reading a spreadsheet of sites for the upload on the Sites page.
 *
 * The file is read in the browser and posted to /admin/sites/bulk as plain
 * rows, so the administrator sees and can correct them before anything is
 * saved, and the server needs no file handling.
 */

export interface SiteImportRow {
  code: string;
  name: string;
  city: string;
  province: string;
  /** Yes or No as typed; blank leaves an existing site as it is. */
  hasStore: string;
}

export const SITE_TEMPLATE_HEADERS = ['Code', 'Name', 'City', 'Province', 'Has store'];

/** Header spellings seen in real lists, matched without spaces or punctuation. */
const HEADER_ALIASES: Record<string, keyof SiteImportRow> = {
  code: 'code', sitecode: 'code', siteno: 'code', sitenumber: 'code', siteid: 'code', costcode: 'code', costcentre: 'code', costcenter: 'code',
  name: 'name', sitename: 'name', site: 'name', description: 'name', sitedescription: 'name',
  city: 'city', town: 'city', location: 'city',
  province: 'province', region: 'province',
  hasstore: 'hasStore', store: 'hasStore', haslocalstore: 'hasStore', localstore: 'hasStore', holdsstock: 'hasStore'
};

const normaliseHeader = (header: string): string =>
  String(header || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

const EMPTY: SiteImportRow = { code: '', name: '', city: '', province: '', hasStore: '' };

function mapRow(raw: Record<string, unknown>): SiteImportRow {
  const row: SiteImportRow = { ...EMPTY };
  for (const [key, value] of Object.entries(raw)) {
    const field = HEADER_ALIASES[normaliseHeader(key)];
    // The first column that maps to a field wins, so "Site" does not overwrite "Site name".
    if (field && !row[field]) row[field] = String(value ?? '').trim();
  }
  row.code = row.code.toUpperCase();
  return row;
}

/**
 * The sites in a .xlsx, .xls or .csv file. Rows with neither a code nor a name
 * are dropped. `problem` says why nothing could be read.
 */
export async function parseSiteFile(file: File): Promise<{ rows: SiteImportRow[]; problem?: string }> {
  // Loaded on use: the spreadsheet library is larger than the rest of the app.
  const [buffer, XLSX] = await Promise.all([file.arrayBuffer(), import('xlsx')]);
  const book = XLSX.read(buffer, { type: 'array' });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) return { rows: [], problem: 'This file has no sheet to read.' };

  // Codes such as 007 must stay as typed, so cells are read as text.
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false });
  if (raw.length === 0) return { rows: [], problem: 'This file has no rows under its headings.' };

  const fields = new Set(Object.keys(raw[0]).map((key) => HEADER_ALIASES[normaliseHeader(key)]));
  if (!fields.has('code') || !fields.has('name')) {
    return {
      rows: [],
      problem: 'No "Code" and "Name" columns found. The first row must hold the column headings, as in the template.'
    };
  }

  const rows = raw.map(mapRow).filter((row) => row.code || row.name);
  return rows.length ? { rows } : { rows: [], problem: 'No sites found in this file.' };
}

export async function downloadSiteTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const examples = [
    { Code: 'HRE-01', Name: 'Harare Depot', City: 'Harare', Province: 'Harare', 'Has store': 'Yes' },
    { Code: 'BYO-02', Name: 'Bulawayo Road Project', City: 'Bulawayo', Province: 'Bulawayo', 'Has store': 'No' }
  ];
  const sheet = XLSX.utils.json_to_sheet(examples, { header: SITE_TEMPLATE_HEADERS });
  sheet['!cols'] = [{ wch: 12 }, { wch: 36 }, { wch: 18 }, { wch: 18 }, { wch: 10 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sites');
  XLSX.writeFile(book, 'site-upload-template.xlsx');
}
