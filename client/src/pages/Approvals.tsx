import React, { useState, useEffect } from 'react';
import { TEXT_LIMITS, isProcurementHead, validatePurchaseOrderDecision } from '@fossil/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import api from '../lib/api';
import PageHeader from '../components/PageHeader';
import { 
  CheckCircle, XCircle, Eye, Loader2, Clock, 
  DollarSign, FileText, AlertTriangle, Package, ShoppingCart
} from 'lucide-react';
import Modal, { ModalFooter } from '../components/Modal';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import FieldError from '../components/FieldError';
import { useFormValidation } from '../lib/useFormValidation';
import WaitingBadge from '../components/WaitingBadge';
import { paymentBasisLabel } from '@fossil/shared';
import QuotationHodQueue from '../components/QuotationHodQueue';
import ResponsiveTable from '../components/ResponsiveTable';

/** High-value flag compares the USD equivalent, so it means the same in every SBU. */
const HIGH_VALUE_USD = 10000;
const isHighValue = (po: any) => (po?.totalAmountUsd ?? po?.totalAmount ?? 0) >= HIGH_VALUE_USD;

function approvalAge(updatedAt: string): { label: string; state: 'ok' | 'warning' | 'overdue' } {
  const ms = Date.now() - new Date(updatedAt).getTime();
  const mins = Math.floor(ms / 60000);
  const hrs = Math.floor(mins / 60);
  const label = hrs > 0 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
  const state = ms > 3600000 ? 'overdue' : ms > 2700000 ? 'warning' : 'ok';
  return { label, state };
}

const statusColors: any = {
  pending_hod: 'bg-fuchsia-100 text-fuchsia-700',
  pending_dept_hod: 'bg-fuchsia-100 text-fuchsia-700',
  pending_proc_hod: 'bg-fuchsia-100 text-fuchsia-700',
  pending_finance: 'bg-amber-100 text-amber-700',
  pending_coo: 'bg-indigo-100 text-indigo-700',
  pending_approvals: 'bg-blue-100 text-blue-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700'
};

// The department-head step was removed, so orders still at it wait on the Head
// of Procurement, as the PO page says.
const statusLabels: any = {
  pending_hod: 'Awaiting Head of Procurement',
  pending_dept_hod: 'Awaiting Head of Procurement',
  pending_proc_hod: 'Awaiting Head of Procurement',
  pending_finance: 'Awaiting Finance',
  pending_coo: 'Awaiting COO',
  pending_approvals: 'Pending Approvals',
  approved: 'Approved',
  rejected: 'Rejected'
};

export default function Approvals() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [pendingItems, setPendingItems] = useState<any[]>([]);
  const [loading, setLoading] = useState<any>(true);
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [showModal, setShowModal] = useState<any>(false);
  const [actionLoading, setActionLoading] = useState<any>(false);
  const [comment, setComment] = useState<any>('');
  // Which button was pressed: comments are optional to approve, a reason is needed to reject.
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const validation = useFormValidation(validatePurchaseOrderDecision, { decision, comment });
  const commentError = validation.errors.reason || validation.errors.comments;

  const openReview = (item: any) => {
    setSelectedItem(item);
    setComment('');
    setDecision('approve');
    validation.reset();
    setShowModal(true);
  };
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());

  useEffect(() => {
    fetchPendingApprovals();
  }, [page, limit, user?.role]);

  const fetchPendingApprovals = async () => {
    try {
      setLoading(true);
      let endpoint = '';
      
      switch (user?.role) {
        case 'department_head':
          endpoint = '/department/pending-po-approvals';
          break;
        case 'finance':
          endpoint = '/finance/pending-approvals';
          break;
        case 'coo':
          endpoint = '/coo/pending-approvals';
          break;
        default:
          // Only the three approving roles have a queue here.
          setPendingItems([]);
          setPagination(emptyPagination());
          return;
      }
      
      const response = await api.get(endpoint, { params: { page, limit } });
      if (response.data.success) {
        setPendingItems(response.data.data || []);
        setPagination(parsePagination(response.data.pagination));
      }
    } catch (error: any) {
      console.error('Failed to fetch approvals:', error);
      showToast('Failed to load pending approvals', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async () => {
    setDecision('approve');
    if (!validation.check({ decision: 'approve', comment })) return;
    try {
      setActionLoading(true);
      let endpoint = '';
      
      switch (user?.role) {
        case 'department_head':
          // Second HOD step (Procurement HOD) uses a distinct endpoint; the
          // requesting-department HOD step uses the standard approve endpoint.
          endpoint =
            selectedItem.status === 'pending_proc_hod'
              ? `/department/purchase-orders/${selectedItem._id}/proc-approve`
              : `/department/purchase-orders/${selectedItem._id}/approve`;
          break;
        case 'finance':
          endpoint = `/finance/purchase-orders/${selectedItem._id}/approve`;
          break;
        case 'coo':
          endpoint = `/coo/purchase-orders/${selectedItem._id}/approve`;
          break;
        default:
          return;
      }

      await api.put(endpoint, { comments: comment });
      showToast('Purchase Order approved successfully', 'success');
      setShowModal(false);
      setComment('');
      fetchPendingApprovals();
    } catch (error: any) {
      if (!validation.fromServer(error)) showToast(error.response?.data?.message || 'Failed to approve', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReject = async () => {
    setDecision('reject');
    if (!validation.check({ decision: 'reject', comment })) return;

    try {
      setActionLoading(true);
      let endpoint = '';
      
      switch (user?.role) {
        case 'department_head':
          endpoint = `/department/purchase-orders/${selectedItem._id}/reject`;
          break;
        case 'finance':
          endpoint = `/finance/purchase-orders/${selectedItem._id}/reject`;
          break;
        case 'coo':
          endpoint = `/coo/purchase-orders/${selectedItem._id}/reject`;
          break;
        default:
          return;
      }
      
      await api.put(endpoint, { reason: comment, comments: comment });
      showToast('Purchase Order rejected', 'success');
      setShowModal(false);
      setComment('');
      fetchPendingApprovals();
    } catch (error: any) {
      if (!validation.fromServer(error)) showToast(error.response?.data?.message || 'Failed to reject', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const getTitle = () => {
    switch (user?.role) {
      case 'department_head':
        return isProcurementHead(user) ? 'Head of Procurement Approval' : 'HOD Approval';
      case 'finance':
        return 'Finance Approval';
      case 'coo':
        return 'COO Authorization';
      default:
        return 'Purchase Order Approvals';
    }
  };

  const getDescription = () => {
    switch (user?.role) {
      case 'department_head':
        return 'Approve purchase orders before Finance review';
      case 'finance':
        return 'Review and approve purchase orders for payment authorization';
      case 'coo':
        return 'Authorize purchase orders at or above the COO limit (USD equivalent)';
      default:
        return 'Review pending purchase orders';
    }
  };

  return (
    <div className="p-8">
      <PageHeader title={getTitle()} subtitle={getDescription()} />

      {/* A department head also approves the quotations procurement selected
          for their department's requisitions. Hidden when none are waiting. */}
      {user?.role === 'department_head' && <QuotationHodQueue />}

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-amber-50 rounded-2xl p-5 border border-amber-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-100 rounded-xl">
              <Clock className="h-6 w-6 text-amber-600" />
            </div>
            <div>
              <p className="text-sm text-amber-600 font-medium">Pending Approval</p>
              <p className="text-2xl font-bold text-amber-700">{pendingItems.length}</p>
            </div>
          </div>
        </div>
        <div className="bg-blue-50 rounded-2xl p-5 border border-blue-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-100 rounded-xl">
              <DollarSign className="h-6 w-6 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-blue-600 font-medium">Total Value</p>
              <p className="text-2xl font-bold text-blue-700">
                {formatCurrency(pendingItems.reduce((sum: any, item: any) => sum + (item.totalAmount || 0), 0), getCurrentSbuCurrency())}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-red-50 rounded-2xl p-5 border border-red-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-red-100 rounded-xl">
              <AlertTriangle className="h-6 w-6 text-red-600" />
            </div>
            <div>
              <p className="text-sm text-red-600 font-medium">High Value (≥ USD 10,000 equiv.)</p>
              <p className="text-2xl font-bold text-red-700">
                {pendingItems.filter((item: any) => isHighValue(item)).length}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Approvals List */}
      <div>
          <ResponsiveTable>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">PO Number</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Supplier</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Items</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Value</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Created</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              {loading ? (
                <TableSkeleton cols={7} />
              ) : pendingItems.length === 0 ? (
                <tbody><tr><td colSpan={7} className="text-center py-12">
                  <CheckCircle className="h-12 w-12 text-green-300 mx-auto mb-4" />
                  <p className="text-gray-500 font-medium">No pending approvals</p>
                  <p className="text-sm text-gray-400 mt-1">All purchase orders are processed</p>
                </td></tr></tbody>
              ) : (
              <tbody>
                {pendingItems.map((item: any) => (
                  <tr key={item._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className="font-mono text-sm font-medium text-primary break-all">
                        {item.poNumber || `PO-${item._id.slice(-6).toUpperCase()}`}
                      </span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <p className="font-medium text-gray-900">
                        {item.supplier?.companyName || 'Unknown Supplier'}
                      </p>
                      <p className="text-sm text-gray-500">{item.supplier?.contactEmail}</p>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className="text-sm text-gray-600">{item.items?.length || 0} items</span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className={`font-semibold ${isHighValue(item) ? 'text-red-600' : 'text-gray-900'}`}>
                        {formatCurrency(item.totalAmount || 0, item.currency)}
                      </span>
                      {isHighValue(item) && (
                        <span className="ml-2 text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full">High Value</span>
                      )}
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      {item.status === 'pending_approvals' ? (
                        <div className="flex flex-col gap-1">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${item.financeApproved ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                            Finance: {item.financeApproved ? 'Approved' : 'Pending'}
                          </span>
                          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${item.cooApproved ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'}`}>
                            COO: {item.cooApproved ? 'Approved' : 'Pending'}
                          </span>
                        </div>
                      ) : (
                        <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[item.status] || statusColors.pending_finance}`}>
                          {statusLabels[item.status] || item.status}
                        </span>
                      )}
                      <WaitingBadge purchaseOrder={item} className="mt-1 flex w-fit" />
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 text-sm text-gray-500">
                      <div>{new Date(item.createdAt).toLocaleDateString('en-ZA')}</div>
                      {(() => {
                        const { label, state } = approvalAge(item.updatedAt || item.createdAt);
                        const cls = state === 'overdue' ? 'bg-red-100 text-red-700' : state === 'warning' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600';
                        return (
                          <span className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${cls}`}>
                            <Clock className="h-3 w-3" />
                            {label}{state !== 'ok' ? ' — overdue (§ 1hr SLA)' : ''}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <button
                        onClick={() => openReview(item)}
                        className="px-2 py-1 text-xs border border-primary rounded bg-primary text-white hover:bg-primary-dark transition-colors"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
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
            itemLabel="approvals"
          />}
      </div>

      {/* Approval Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => { setShowModal(false); setComment(''); }}
        title="Review Purchase Order"
        size="xl"
      >
        {selectedItem && (
          <div className="space-y-6">
            {/* PO Details */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm text-gray-500">PO Number</label>
                <p className="font-mono font-medium text-primary">
                  {selectedItem.poNumber || `PO-${selectedItem._id.slice(-6).toUpperCase()}`}
                </p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Date Created</label>
                <p className="text-gray-900">{new Date(selectedItem.createdAt).toLocaleDateString('en-ZA')}</p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Supplier</label>
                <p className="text-gray-900 font-medium">{selectedItem.supplier?.companyName}</p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Total Value</label>
                <p className={`text-xl font-bold ${isHighValue(selectedItem) ? 'text-red-600' : 'text-gray-900'}`}>
                  {formatCurrency(selectedItem.totalAmount || 0, selectedItem.currency)}
                </p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Payment Terms</label>
                <p className="text-gray-900">{selectedItem.paymentTerms || 'Not specified'}</p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Payment</label>
                <p className="text-gray-900">{paymentBasisLabel(selectedItem.paymentBasis, selectedItem.creditDays)}</p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Expected Delivery</label>
                <p className="text-gray-900">
                  {selectedItem.expectedDeliveryDate 
                    ? new Date(selectedItem.expectedDeliveryDate).toLocaleDateString('en-ZA')
                    : 'Not specified'}
                </p>
              </div>
            </div>

            {/* Approval Status */}
            {selectedItem.status === 'pending_approvals' && (
              <div className="bg-blue-50 rounded-xl p-4 border border-blue-100">
                <p className="text-sm font-medium text-blue-800 mb-3">Approval Status</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className={`rounded-lg p-3 ${selectedItem.financeApproved ? 'bg-green-50 border border-green-200' : 'bg-amber-50 border border-amber-200'}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-700">Finance</span>
                      {selectedItem.financeApproved ? (
                        <CheckCircle className="h-5 w-5 text-green-600" />
                      ) : (
                        <Clock className="h-5 w-5 text-amber-600" />
                      )}
                    </div>
                    <p className={`text-xs mt-1 ${selectedItem.financeApproved ? 'text-green-700' : 'text-amber-700'}`}>
                      {selectedItem.financeApproved ? 'Approved' : 'Pending'}
                    </p>
                    {selectedItem.financeApprovedAt && (
                      <p className="text-xs text-gray-500 mt-1">
                        {new Date(selectedItem.financeApprovedAt).toLocaleDateString('en-ZA')}
                      </p>
                    )}
                  </div>
                  <div className={`rounded-lg p-3 ${selectedItem.cooApproved ? 'bg-green-50 border border-green-200' : 'bg-purple-50 border border-purple-200'}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-700">COO</span>
                      {selectedItem.cooApproved ? (
                        <CheckCircle className="h-5 w-5 text-green-600" />
                      ) : (
                        <Clock className="h-5 w-5 text-purple-600" />
                      )}
                    </div>
                    <p className={`text-xs mt-1 ${selectedItem.cooApproved ? 'text-green-700' : 'text-purple-700'}`}>
                      {selectedItem.cooApproved ? 'Approved' : 'Pending'}
                    </p>
                    {selectedItem.cooApprovedAt && (
                      <p className="text-xs text-gray-500 mt-1">
                        {new Date(selectedItem.cooApprovedAt).toLocaleDateString('en-ZA')}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* High Value Warning */}
            {isHighValue(selectedItem) && (
              <div className="bg-red-50 rounded-xl p-4 border border-red-100">
                <div className="flex items-center gap-2 text-red-700">
                  <AlertTriangle className="h-5 w-5" />
                  <span className="font-medium">High Value Purchase Order</span>
                </div>
                <p className="text-sm text-red-600 mt-1">
                  This PO exceeds USD 10,000 equivalent. Please review carefully before approval.
                </p>
              </div>
            )}

            {/* Items */}
            <div>
              <label className="text-sm text-gray-500 mb-2 block">Line Items</label>
              <div className="overflow-x-auto max-h-48 overflow-y-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="sticky top-0">
                    <tr>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Description</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Qty</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Unit Price</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedItem.items?.map((item: any, index: any) => (
                      <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                        <td className="py-2 px-3 border-b border-gray-100">{item.description}</td>
                        <td className="py-2 px-3 border-b border-gray-100">{item.quantity} {item.unit}</td>
                        <td className="py-2 px-3 border-b border-gray-100">{formatCurrency(item.unitPrice || 0, selectedItem.currency)}</td>
                        <td className="py-2 px-3 border-b border-gray-100 font-medium">{formatCurrency(item.totalPrice || 0, selectedItem.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-gray-50">
                    <tr>
                      <td colSpan={3} className="py-2 px-3 text-sm font-medium text-right border-b border-gray-100">Subtotal:</td>
                      <td className="py-2 px-3 text-sm font-medium border-b border-gray-100">{formatCurrency(selectedItem.subtotal || 0, selectedItem.currency)}</td>
                    </tr>
                    {selectedItem.vatAmount > 0 && (
                      <tr>
                        <td colSpan={3} className="py-2 px-3 text-sm font-medium text-right border-b border-gray-100">VAT:</td>
                        <td className="py-2 px-3 text-sm font-medium border-b border-gray-100">{formatCurrency(selectedItem.vatAmount || 0, selectedItem.currency)}</td>
                      </tr>
                    )}
                    <tr>
                      <td colSpan={3} className="py-2 px-3 text-sm font-bold text-right border-b border-gray-100">Total:</td>
                      <td className="py-2 px-3 text-sm font-bold border-b border-gray-100">{formatCurrency(selectedItem.totalAmount || 0, selectedItem.currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Previous Approvals (for COO) */}
            {user?.role === 'coo' && selectedItem.approvalHistory?.length > 0 && (
              <div>
                <label className="text-sm text-gray-500 mb-2 block">Approval History</label>
                <div className="space-y-2">
                  {selectedItem.approvalHistory.filter((h: any) => h.action === 'finance_approved').map((history: any, index: any) => (
                    <div key={index} className="bg-green-50 rounded-xl p-4 border border-green-100">
                      <div className="flex items-center gap-2 text-green-700">
                        <CheckCircle className="h-5 w-5" />
                        <span className="font-medium">Finance Approved</span>
                      </div>
                      <p className="text-sm text-green-600 mt-1">
                        {history.comments && `"${history.comments}"`}
                      </p>
                      <p className="text-xs text-green-500 mt-1">
                        {new Date(history.timestamp).toLocaleString('en-ZA')}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Comment */}
            <div ref={validation.formRef}>
              <label htmlFor="po-review-comment" className="block text-sm font-medium text-gray-700 mb-2">
                Comments (required for rejection)
              </label>
              <textarea
                id="po-review-comment"
                value={comment}
                onChange={(e: any) => setComment(e.target.value)}
                rows={3}
                maxLength={TEXT_LIMITS.long}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
                placeholder="Add your comments or reason for decision..."
                {...(commentError ? { 'aria-invalid': true as const } : {})}
              />
              <FieldError message={commentError} />
            </div>

            {/* Actions */}
            <ModalFooter>
              <button
                onClick={() => { setShowModal(false); setComment(''); }}
                className="px-4 py-2 text-sm text-gray-700 font-medium hover:bg-gray-100 rounded-lg transition-colors"
                disabled={actionLoading}
              >
                Cancel
              </button>
              <button
                onClick={handleReject}
                disabled={actionLoading}
                className="flex items-center gap-2 px-4 py-2 text-sm border border-red-200 text-red-700 font-medium rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                Reject
              </button>
              <button
                onClick={handleApprove}
                disabled={actionLoading}
                className="flex items-center gap-2 px-4 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
              >
                {actionLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                Approve
              </button>
            </ModalFooter>
          </div>
        )}
      </Modal>
    </div>
  );
}
