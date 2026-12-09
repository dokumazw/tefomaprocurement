import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { isProcurementHead } from '@fossil/shared';
import { formatReportCell } from '../../lib/reportFormat';
import type { ReportSection } from '../../lib/reportExport';

const RIGHT = new Set(['money', 'number', 'percent', 'duration']);
const PAGE = 50;

/** Where each kind of record opens, and who may open it (as the routes allow). */
const LINKS: Record<string, { path: (id: string) => string; roles: string[] }> = {
  po: { path: (id) => `/app/purchase-orders/${id}`, roles: ['admin', 'procurement_officer', 'finance', 'coo'] },
  requisition: { path: (id) => `/app/requisitions/${id}`, roles: ['procurement_officer', 'department_head'] },
  invoice: { path: (id) => `/app/invoices/${id}`, roles: ['finance'] },
  supplier: { path: (id) => `/app/suppliers/${id}`, roles: ['admin', 'procurement_officer', 'coo'] },
  rfq: { path: (id) => `/app/rfqs/${id}`, roles: ['procurement_officer'] }
};

function rolesOf(user: any): string[] {
  return isProcurementHead(user) ? [user.role, 'procurement_officer'] : [user?.role];
}

function sortValue(value: unknown, format?: string): number | string {
  if (value === null || value === undefined || value === '') return format && RIGHT.has(format) ? -Infinity : '';
  if (format && RIGHT.has(format)) return Number(value);
  if (format === 'date' || format === 'datetime') return new Date(value as string).getTime();
  return String(value).toLowerCase();
}

/**
 * One report table: click a heading to sort, search when it is long, and open
 * the order, requisition, invoice or supplier a row names.
 */
export default function ReportTable({ section, currency, user }: { section: ReportSection; currency: string; user: any }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const roles = rolesOf(user);

  const rows = useMemo(() => {
    let list = section.rows;
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((row) => section.columns.some((c) => formatReportCell(row[c.key], c.format, currency).toLowerCase().includes(q)));
    }
    if (sort) {
      const col = section.columns.find((c) => c.key === sort.key);
      list = [...list].sort((a, b) => {
        const x = sortValue(a[sort.key], col?.format);
        const y = sortValue(b[sort.key], col?.format);
        return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
      });
    }
    return list;
  }, [section, query, sort, currency]);

  if (!section.rows.length) return <p className="text-sm text-gray-400 italic">{section.empty}</p>;

  const shown = showAll ? rows : rows.slice(0, PAGE);
  const cell = (row: Record<string, any>, c: (typeof section.columns)[number]) => {
    const text = formatReportCell(row[c.key], c.format, currency);
    const kind = row._link || c.link;
    const id = kind ? row._ids?.[kind] : undefined;
    const target = kind && id ? LINKS[kind] : undefined;
    if (target && text && target.roles.some((r) => roles.includes(r))) {
      return (
        <Link to={target.path(String(id))} className="text-primary hover:underline">
          {text}
        </Link>
      );
    }
    return text;
  };

  return (
    <div>
      {section.rows.length > 10 && (
        <div className="relative w-full sm:w-64 mb-2">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search this table"
            className="w-full pl-8 pr-2 py-1.5 text-sm border border-gray-200 rounded-lg"
          />
        </div>
      )}
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-gray-200">
              {section.columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} className={`px-2 py-2 whitespace-nowrap ${c.format && RIGHT.has(c.format) ? 'text-right' : 'text-left'}`}>
                    <button
                      type="button"
                      onClick={() => setSort(active && sort!.dir === -1 ? { key: c.key, dir: 1 } : { key: c.key, dir: active ? -1 : RIGHT.has(c.format || '') ? -1 : 1 })}
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${active ? 'text-gray-900' : 'text-gray-500 hover:text-gray-800'}`}
                      title="Sort"
                    >
                      {c.label}
                      {active && (sort!.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr key={i} className="border-b border-gray-100 last:border-0 hover:bg-gray-50/70">
                {section.columns.map((c) => (
                  <td key={c.key} className={`px-2 py-1.5 text-gray-700 align-top ${c.format && RIGHT.has(c.format) ? 'text-right tabular-nums whitespace-nowrap' : ''}`}>
                    {cell(row, c)}
                  </td>
                ))}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={section.columns.length} className="px-2 py-3 text-sm text-gray-400 italic">
                  Nothing matches "{query}".
                </td>
              </tr>
            )}
          </tbody>
          {section.totals && !query && (
            <tfoot>
              <tr className="border-t-2 border-gray-300">
                {section.columns.map((c) => (
                  <td key={c.key} className={`px-2 py-1.5 font-semibold text-gray-900 ${c.format && RIGHT.has(c.format) ? 'text-right tabular-nums whitespace-nowrap' : ''}`}>
                    {formatReportCell(section.totals![c.key], c.format, currency)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {rows.length > PAGE && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs font-medium text-primary hover:underline">
          {showAll ? 'Show fewer' : `Show all ${rows.length} rows`}
        </button>
      )}
      {section.shownOf && (
        <p className="text-xs text-gray-400 mt-2">The first {section.rows.length} of {section.shownOf} are shown.</p>
      )}
    </div>
  );
}
