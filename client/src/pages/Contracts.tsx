import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileSignature, Loader2, Paperclip, Search } from 'lucide-react';
import { CONTRACT_STATES, CONTRACT_STATE_LABELS, CONTRACT_TYPES, dateKey, todayKey, type ContractState } from '@fossil/shared';
import PageHeader from '../components/PageHeader';
import FilterSelect from '../components/FilterSelect';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { useToast } from '../components/Toast';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { contractsAPI } from '../services/contracts.service';
import ResponsiveTable from '../components/ResponsiveTable';
import {
  ContractStateBadge,
  contractTiming,
  contractTypeLabel,
  contractValue,
  formatDay,
  type Contract
} from '../components/contracts/contractUi';

/** One CSV cell, quoted, with formula characters defused so a spreadsheet does not run them. */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const EMPTY_COUNTS = Object.fromEntries(CONTRACT_STATES.map((state) => [state, 0])) as Record<ContractState, number>;

/** Where a contract opens: the Contracts tab of its supplier's page. */
function contractLink(contract: Contract): string {
  return `/app/suppliers/${contract.supplier?._id}?tab=contracts`;
}

/**
 * The contracts register: every supplier's contracts in one list, soonest to
 * expire first, with a CSV download of what the filters show. Contracts are
 * added and changed on the supplier's own page.
 */
export default function Contracts() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [rows, setRows] = useState<Contract[]>([]);
  const [counts, setCounts] = useState<Record<ContractState, number>>(EMPTY_COUNTS);
  const [suppliers, setSuppliers] = useState<Array<{ _id: string; companyName: string; supplierCode?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [state, setState] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [type, setType] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput.trim());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });

  const filters = {
    state: state || undefined,
    supplierId: supplierId || undefined,
    type: type || undefined,
    search: search || undefined
  };

  useEffect(() => {
    setPage(1);
  }, [state, supplierId, type, search, pageSize]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError('');
        const response = await contractsAPI.register({ ...filters, page, limit: pageSize });
        if (cancelled) return;
        const data = response.data?.data || {};
        setRows(data.contracts || []);
        setCounts({ ...EMPTY_COUNTS, ...(data.counts || {}) });
        setSuppliers(data.suppliers || []);
        setPagination({
          page: data.pagination?.page || 1,
          pages: data.pagination?.pages || 1,
          total: data.pagination?.total || 0
        });
      } catch (err: any) {
        if (!cancelled) setError(err?.response?.data?.message || 'Could not load the contracts');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, supplierId, type, search, page, pageSize]);

  const exportCsv = async () => {
    try {
      setExporting(true);
      const response = await contractsAPI.register({ ...filters, all: 1 });
      const all: Contract[] = response.data?.data?.contracts || [];
      const header = [
        'Supplier',
        'Supplier code',
        'Contract',
        'Reference',
        'Type',
        'State',
        'Start date',
        'End date',
        'Days left',
        'Value',
        'Currency',
        'Payment terms',
        'Warning period (days)',
        'Signed copy',
        'Terminated on',
        'Termination reason',
        'Internal notes'
      ];
      const lines = all.map((contract) => [
        contract.supplier?.companyName,
        contract.supplier?.supplierCode,
        contract.title,
        contract.reference,
        contractTypeLabel(contract.type),
        CONTRACT_STATE_LABELS[contract.state],
        dateKey(contract.startDate),
        dateKey(contract.endDate),
        contract.daysLeft,
        contract.value,
        typeof contract.value === 'number' ? contract.currency : '',
        contract.paymentTerms,
        contract.endDate ? contract.noticeDays : '',
        contract.document?.name || '',
        dateKey(contract.termination?.at),
        contract.termination?.reason,
        contract.notes
      ]);
      const csv = [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
      // A byte-order mark so Excel reads the UTF-8 correctly.
      const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `contracts-${todayKey()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      showToast(err?.response?.data?.message || 'Could not download the contracts', 'error');
    } finally {
      setExporting(false);
    }
  };

  const totalAll = CONTRACT_STATES.reduce((sum, key) => sum + (counts[key] || 0), 0);
  const stateOptions = [
    { value: '', label: 'All', count: totalAll },
    ...CONTRACT_STATES.map((key) => ({ value: key, label: CONTRACT_STATE_LABELS[key], count: counts[key] || 0 }))
  ];
  const supplierOptions = [
    { value: '', label: 'All' },
    ...suppliers.map((supplier) => ({ value: supplier._id, label: supplier.companyName }))
  ];
  const typeOptions = [{ value: '', label: 'All' }, ...CONTRACT_TYPES.map((key) => ({ value: key, label: contractTypeLabel(key) }))];
  const attention = (counts.expiring || 0) + (counts.expired || 0);

  return (
    <div className="p-4 sm:p-8">
      <PageHeader
        title="Contracts"
        subtitle="Every supplier contract, soonest to expire first. Contracts are added and changed on the supplier's page."
        actions={
          <button
            type="button"
            onClick={exportCsv}
            disabled={exporting || pagination.total === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Download CSV
          </button>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {CONTRACT_STATES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setState(state === key ? '' : key)}
            className={`rounded-2xl border p-4 text-left transition-colors ${state === key ? 'border-primary bg-primary/5' : 'border-gray-100 bg-white hover:border-gray-200'}`}
          >
            <p className="text-xs font-medium text-gray-500">{CONTRACT_STATE_LABELS[key]}</p>
            <p className="mt-1 text-2xl font-bold text-gray-900">{counts[key] || 0}</p>
          </button>
        ))}
      </div>

      {attention > 0 && !state && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {counts.expiring || 0} contract{(counts.expiring || 0) === 1 ? '' : 's'} expiring soon and {counts.expired || 0} expired. An expired contract does not stop the supplier being used; renew it or record a new one.
        </p>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100">
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 md:flex-row md:items-center">
          <label className="relative flex-1">
            <span className="sr-only">Search contracts</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search by contract, reference or supplier"
              maxLength={100}
              className="w-full rounded-xl border border-gray-300 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-primary"
            />
          </label>
          <FilterSelect label="State" options={stateOptions} value={state} onChange={setState} />
          <FilterSelect label="Supplier" options={supplierOptions} value={supplierId} onChange={setSupplierId} />
          <FilterSelect label="Type" options={typeOptions} value={type} onChange={setType} />
        </div>

        {loading ? (
          <TableSkeleton cols={7} rows={6} />
        ) : error ? (
          <p className="p-6 text-sm text-red-700">{error}</p>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-gray-500">
            <FileSignature className="h-8 w-8 text-gray-300" />
            {totalAll === 0 && !search && !supplierId && !type
              ? 'No contracts recorded yet. Add one from a supplier’s page, on its Contracts tab.'
              : 'No contracts match these filters.'}
          </div>
        ) : (
          <ResponsiveTable>
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Contract</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3">State</th>
                  <th className="px-4 py-3 text-right">Value</th>
                  <th className="px-4 py-3">Signed copy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((contract) => (
                  <tr
                    key={`${contract.supplier?._id}-${contract._id}`}
                    className="cursor-pointer hover:bg-gray-50"
                    onClick={() => navigate(contractLink(contract))}
                  >
                    <td className="px-4 py-3">
                      <Link to={contractLink(contract)} onClick={(event) => event.stopPropagation()} className="font-medium text-gray-900 hover:text-primary">
                        {contract.title}
                      </Link>
                      {contract.reference && <p className="text-xs text-gray-500">{contract.reference}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900">{contract.supplier?.companyName}</p>
                      {contract.supplier?.supplierCode && <p className="text-xs text-gray-500">{contract.supplier.supplierCode}</p>}
                    </td>
                    <td className="px-4 py-3 text-gray-700">{contractTypeLabel(contract.type)}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-gray-700">
                      {formatDay(contract.startDate)} – {contract.endDate ? formatDay(contract.endDate) : 'no end date'}
                    </td>
                    <td className="px-4 py-3">
                      <ContractStateBadge state={contract.state} />
                      <p className="mt-1 text-xs text-gray-500 whitespace-nowrap">{contractTiming(contract)}</p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap text-gray-900">{contractValue(contract) || '—'}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {contract.hasDocument ? (
                        <span className="inline-flex items-center gap-1 text-gray-700"><Paperclip className="h-3.5 w-3.5" /> Attached</span>
                      ) : (
                        'None'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}

        <Pagination
          page={pagination.page}
          pages={pagination.pages}
          total={pagination.total}
          onPageChange={setPage}
          pageSize={pageSize}
          onPageSizeChange={setPageSize}
          itemLabel="contracts"
        />
      </div>
    </div>
  );
}
