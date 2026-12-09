import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { procurementAPI, financeAPI, cooAPI } from '../lib/api';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { PAYMENT_BASIS_FILTER_LABELS, isProcurementHead } from '@fossil/shared';
import { CreditDueNote, PaymentBasisBadge } from '../components/PaymentBasisFields';
import FilterSelect from '../components/FilterSelect';
import PageHeader from '../components/PageHeader';
import { 
  Search, 
  Plus,
  ShoppingCart,
  Calendar,
  DollarSign,
  Loader2,
  CheckCircle,
  XCircle,
  Clock,
  Send,
  Truck
} from 'lucide-react';
import ViewButton from '../components/ViewButton';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { CreatePurchaseOrderDrawer } from '../components/PurchaseOrderForm';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import ResponsiveTable from '../components/ResponsiveTable';

const statusColors: any = {
  draft: 'bg-gray-100 text-gray-700',
  pending_hod: 'bg-purple-100 text-purple-700',
  pending_dept_hod: 'bg-purple-100 text-purple-700',
  pending_proc_hod: 'bg-fuchsia-100 text-fuchsia-700',
  pending_finance: 'bg-amber-100 text-amber-700',
  pending_coo: 'bg-indigo-100 text-indigo-700',
  pending_approvals: 'bg-blue-100 text-blue-700',
  approved: 'bg-blue-100 text-blue-700',
  rejected: 'bg-red-100 text-red-700',
  issued: 'bg-green-100 text-green-700',
  partially_received: 'bg-cyan-100 text-cyan-700',
  completed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-gray-100 text-gray-700'
};

const statusIcons: any = {
  draft: Clock,
  pending_hod: Clock,
  pending_dept_hod: Clock,
  pending_proc_hod: Clock,
  pending_finance: Clock,
  pending_coo: Clock,
  pending_approvals: Clock,
  approved: CheckCircle,
  rejected: XCircle,
  issued: Send,
  partially_received: Truck,
  completed: CheckCircle,
  cancelled: XCircle
};

export default function PurchaseOrders() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { user } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState<any>(true);
  const [searchInput, setSearch] = useState<any>('');
  // The box shows what's typed; the list is fetched once typing pauses.
  const search = useDebouncedValue(searchInput);
  const [statusFilter, setStatusFilter] = useState<any>('');
  // Cash, credit or not stated; finance can also ask for credit orders delivered and not yet paid.
  const [paymentFilter, setPaymentFilter] = useState('');
  const [submitting, setSubmitting] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());

  const isFinance = user?.role === 'finance';
  const isCoo = user?.role === 'coo';
  // Raising and submitting POs is procurement's; everyone else here only reads.
  const isProcurement = user?.role === 'procurement_officer' || isProcurementHead(user);
  // The create drawer lives in the URL (?new=1, with ?quotation= when it is
  // raised from one), so links from elsewhere can open it and Back closes it.
  const [searchParams, setSearchParams] = useSearchParams();
  const createOpen = isProcurement && searchParams.get('new') === '1';

  const openCreate = () => {
    setSearchParams((params) => {
      params.set('new', '1');
      return params;
    });
  };

  const closeCreate = () => {
    setSearchParams(
      (params) => {
        params.delete('new');
        params.delete('quotation');
        return params;
      },
      { replace: true }
    );
  };

  // Straight to the new order, where it is submitted for approval. Replacing
  // the ?new=1 entry means Back from there returns to the list.
  const handleCreated = (poId?: string) => {
    if (poId) {
      navigate(`/app/purchase-orders/${poId}`, { replace: true });
      return;
    }
    closeCreate();
    fetchOrders();
  };

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, paymentFilter]);

  useEffect(() => {
    fetchOrders();
  }, [page, limit, search, statusFilter, paymentFilter, isFinance, isCoo]);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      // Each approving role reads from its own scoped endpoint; procurement
      // (officers/admin/procurement head) uses the procurement endpoint.
      const apiToUse = isFinance ? financeAPI : isCoo ? cooAPI : procurementAPI;
      const response = await apiToUse.getPurchaseOrders({ 
        search, 
        status: statusFilter,
        payment: paymentFilter || undefined,
        page,
        limit
      });
      setOrders(response.data.data);
      setPagination(parsePagination(response.data.pagination));
    } catch (error: any) {
      console.error('Error fetching orders:', error);
      showToast(error.response?.data?.message || 'Failed to fetch purchase orders', 'error');
    } finally {
      setLoading(false);
    }
  };


  const formatStatus = (status: any) => {
    // As on the PO page: orders left at the removed department-head step wait
    // on the Head of Procurement too.
    if (['pending_hod', 'pending_dept_hod', 'pending_proc_hod'].includes(status)) {
      return 'Pending Head of Procurement';
    }
    return status.split('_').map((word: any) =>
      word.charAt(0).toUpperCase() + word.slice(1)
    ).join(' ');
  };

  const handleSubmit = async (poId: any) => {
    try {
      setSubmitting(poId);
      await procurementAPI.submitPurchaseOrder(poId);
      showToast('Purchase order submitted to the Head of Procurement for approval', 'success');
      fetchOrders();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to submit purchase order', 'error');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="p-8">
      <PageHeader
        title="Purchase Orders"
        subtitle="Manage and track purchase orders"
        bottomSpacing="mb-4"
      />

      {/* Filters */}
      <div className="mb-4">
        <div className="flex flex-col md:flex-row md:items-center gap-4">
          {isProcurement && (
            <button
              type="button"
              onClick={openCreate}
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-sm bg-primary text-white rounded-lg font-medium hover:bg-primary-dark transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Create PO from Quotation
            </button>
          )}
          {/* Pushed to the right edge, with or without the button beside it. */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 md:ml-auto">
            <div className="relative w-full sm:w-52">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search purchase orders..."
                value={searchInput}
                onChange={(e: any) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              />
            </div>
            <FilterSelect
              size="sm"
              label="Status"
              options={[
                { value: '', label: 'All' },
                { value: 'draft', label: 'Draft' },
                { value: 'pending_finance', label: 'Pending Finance' },
                { value: 'pending_coo', label: 'Pending COO' },
                { value: 'pending_approvals', label: 'Pending Approvals' },
                { value: 'approved', label: 'Approved' },
                { value: 'issued', label: 'Issued' },
                { value: 'completed', label: 'Completed' }
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
            />
            {/* The COO's list is their approval queue, which takes no filters. */}
            {!isCoo && (
              <FilterSelect
                size="sm"
                label="Payment"
                options={[
                  { value: '', label: 'All' },
                  { value: 'credit', label: PAYMENT_BASIS_FILTER_LABELS.credit },
                  { value: 'cash', label: PAYMENT_BASIS_FILTER_LABELS.cash },
                  { value: 'not_stated', label: PAYMENT_BASIS_FILTER_LABELS.not_stated },
                  ...(isFinance
                    ? [{ value: 'credit_unpaid', label: PAYMENT_BASIS_FILTER_LABELS.credit_unpaid }]
                    : [])
                ]}
                value={paymentFilter}
                onChange={setPaymentFilter}
                className={isFinance ? 'md:w-72' : undefined}
              />
            )}
          </div>
        </div>
      </div>

      {/* Orders Table */}
      <div>
        <ResponsiveTable>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">PO Number</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Supplier</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Total Amount</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Payment</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Expected Delivery</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
                <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Created</th>
                <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            {loading ? (
              <TableSkeleton cols={8} />
            ) : orders.length === 0 ? (
              <tbody><tr><td colSpan={8} className="text-center py-12 text-gray-500">
                <ShoppingCart className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                <p className="text-lg font-medium text-gray-900">No purchase orders found</p>
                <p className="mt-1">Create your first purchase order to get started</p>
              </td></tr></tbody>
            ) : (
              <tbody>
                {orders.map((order: any) => {
                  const StatusIcon = statusIcons[order.status] || Clock;
                  return (
                    <tr key={order._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                      <td className="py-2 px-3 border-b border-gray-100">
                        <span className="font-medium text-gray-900">{order.poNumber}</span>
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-gray-600">
                        {order.supplier?.companyName}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100">
                        <div className="flex items-center gap-1 font-semibold text-gray-900">
                          <DollarSign className="h-4 w-4 text-gray-400" />
                          {formatCurrency(order.totalAmount, order.currency || order.quotation?.currency || getCurrentSbuCurrency())}
                        </div>
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100">
                        <PaymentBasisBadge order={order} />
                        {order.creditPaymentDue && (
                          <CreditDueNote
                            dueDate={order.creditPaymentDue.dueDate}
                            daysOverdue={order.creditPaymentDue.daysOverdue}
                            className="block mt-1 text-xs"
                          />
                        )}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-gray-600">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-4 w-4 text-gray-400" />
                          {order.expectedDeliveryDate ? new Date(order.expectedDeliveryDate).toLocaleDateString('en-ZA') : '-'}
                        </div>
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100">
                        {order.status === 'pending_approvals' ? (
                          <div className="flex flex-col gap-1">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${order.financeApproved ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                              Finance: {order.financeApproved ? 'Approved' : 'Pending'}
                            </span>
                            <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${order.cooApproved ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'}`}>
                              COO: {order.cooApproved ? 'Approved' : 'Pending'}
                            </span>
                          </div>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${statusColors[order.status]}`}>
                            <StatusIcon className="h-3.5 w-3.5" />
                            {formatStatus(order.status)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-gray-500">
                        {new Date(order.createdAt).toLocaleDateString('en-ZA')}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {isProcurement && order.status === 'draft' && (
                            <button
                              onClick={() => handleSubmit(order._id)}
                              disabled={submitting === order._id}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-primary text-white hover:bg-primary-dark rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                            >
                              {submitting === order._id ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Submitting...
                                </>
                              ) : (
                                <>
                                  <Send className="h-3 w-3" />
                                  Submit for Approval
                                </>
                              )}
                            </button>
                          )}
                          <ViewButton
                            size="xs"
                            showIcon={false}
                            onClick={() => navigate(`/app/purchase-orders/${order._id}`)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>
        </ResponsiveTable>
        {!loading && <Pagination
          page={page}
          pages={pagination.pages}
          total={pagination.total}
          onPageChange={setPage}
          pageSize={limit}
          onPageSizeChange={(s) => { setLimit(s); setPage(1); }}
          itemLabel="purchase orders"
        />}
      </div>

      <CreatePurchaseOrderDrawer
        isOpen={createOpen}
        quotationId={searchParams.get('quotation')}
        onClose={closeCreate}
        onSaved={handleCreated}
      />
    </div>
  );
}

