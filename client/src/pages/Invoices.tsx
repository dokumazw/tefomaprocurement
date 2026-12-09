import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { financeAPI } from '../lib/api';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { useToast } from '../components/Toast';
import { Loader2, Search, AlertTriangle, CheckCircle } from 'lucide-react';
import ViewButton from '../components/ViewButton';
import FilterSelect from '../components/FilterSelect';
import PageHeader from '../components/PageHeader';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { CreditDueNote, invoiceCreditDue } from '../components/PaymentBasisFields';
import ResponsiveTable from '../components/ResponsiveTable';

const statusColors: Record<string, string> = {
  submitted: 'bg-blue-100 text-blue-700',
  variance: 'bg-amber-100 text-amber-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
  paid: 'bg-emerald-100 text-emerald-700',
  partially_paid: 'bg-cyan-100 text-cyan-700'
};

export default function Invoices() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [invoices, setInvoices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearch] = useState('');
  // The box shows what's typed; the list is fetched once typing pauses.
  const search = useDebouncedValue(searchInput);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  useEffect(() => {
    fetchInvoices();
  }, [page, limit, search, statusFilter]);

  const fetchInvoices = async () => {
    try {
      setLoading(true);
      const res = await financeAPI.getInvoices({ search, status: statusFilter, page, limit });
      setInvoices(res.data.data);
      setPagination(parsePagination(res.data.pagination));
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load invoices', 'error');
    } finally {
      setLoading(false);
    }
  };

  const formatStatus = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="p-6">
      <PageHeader
        title="Invoices"
        subtitle="Three-way match and accounts payable"
        actions={
          <button
            onClick={() => navigate('/app/payments')}
            className="px-3 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
          >
            Payments
          </button>
        }
      />

      <div className="mb-4 flex flex-col sm:flex-row sm:items-center gap-3 md:justify-end">
        <div className="relative w-full sm:w-52">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search invoice number..."
            value={searchInput}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>
        <FilterSelect
          size="sm"
          label="Status"
          options={[
            { value: '', label: 'All' },
            { value: 'submitted', label: 'Submitted' },
            { value: 'variance', label: 'Variance' },
            { value: 'approved', label: 'Approved' },
            { value: 'paid', label: 'Paid' },
            { value: 'rejected', label: 'Rejected' }
          ]}
          value={statusFilter}
          onChange={setStatusFilter}
        />
      </div>

      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Invoice</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">PO</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Supplier</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Amount</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Match</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap" />
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={7} />
          ) : invoices.length === 0 ? (
            <tbody><tr><td colSpan={7} className="text-center py-12 text-gray-500">No invoices found</td></tr></tbody>
          ) : (
            <tbody>
              {invoices.map((inv) => {
                // On a credit order: the invoice date plus the order's credit days.
                const creditDue = invoiceCreditDue(inv);
                return (
                <tr key={inv._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className="py-2 px-3 border-b border-gray-100 font-medium">{inv.invoiceNumber}</td>
                  <td className="py-2 px-3 border-b border-gray-100">{inv.purchaseOrder?.poNumber || '—'}</td>
                  <td className="py-2 px-3 border-b border-gray-100">{inv.supplier?.companyName || '—'}</td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    {formatCurrency(inv.totalAmount, inv.currency || getCurrentSbuCurrency())}
                    {creditDue && (
                      <CreditDueNote
                        dueDate={creditDue.dueDate}
                        daysOverdue={creditDue.daysOverdue}
                        settled={!creditDue.owed}
                        className="block text-xs"
                      />
                    )}
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${statusColors[inv.status] || 'bg-gray-100'}`}>
                      {formatStatus(inv.status)}
                    </span>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    {inv.matchResult?.matched ? (
                      <CheckCircle className="h-5 w-5 text-green-600" />
                    ) : (
                      <AlertTriangle className="h-5 w-5 text-amber-500" />
                    )}
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <ViewButton size="xs" showIcon={false} onClick={() => navigate(`/app/invoices/${inv._id}`)} />
                  </td>
                </tr>
                );
              })}
            </tbody>
          )}
        </table>
        {!loading && <Pagination
          page={page}
          pages={pagination.pages}
          total={pagination.total}
          onPageChange={setPage}
          pageSize={limit}
          onPageSizeChange={(s) => { setLimit(s); setPage(1); }}
          itemLabel="invoices"
        />}
      </ResponsiveTable>
    </div>
  );
}
