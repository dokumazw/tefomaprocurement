import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import api, { departmentAPI } from '../lib/api';
import FilterSelect from '../components/FilterSelect';
import PageHeader from '../components/PageHeader';
import { Plus, Search, Send, Package, Loader2, Truck } from 'lucide-react';
import ViewButton from '../components/ViewButton';
import Modal, { ModalFooter } from '../components/Modal';
import Drawer from '../components/Drawer';
import RequisitionForm, { type RequisitionFormHandle } from '../components/RequisitionForm';
import { CreateRFQDrawer } from '../components/RFQForm';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import {
  journeyStatus,
  REQUISITION_STATUS_COLORS as statusColors,
  REQUISITION_STATUS_LABELS as statusLabels
} from '../lib/requisitionJourney';
import { TEXT_LIMITS, isProcurementHead, validateRequisitionDecision } from '@fossil/shared';
import FieldError from '../components/FieldError';
import { useFormValidation } from '../lib/useFormValidation';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { OPEN_STORE_REQUISITION, requestDeliveredItems } from '../lib/collectFromStores';
import WaitingBadge from '../components/WaitingBadge';
import SpecFlagBadge from '../components/SpecFlagBadge';
import ResponsiveTable from '../components/ResponsiveTable';

const priorityColors: any = {
  low: 'bg-gray-100 text-gray-600',
  medium: 'bg-blue-100 text-blue-600',
  high: 'bg-orange-100 text-orange-600',
  urgent: 'bg-red-100 text-red-600'
};

export default function Requisitions() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [requisitions, setRequisitions] = useState<any[]>([]);
  const [loading, setLoading] = useState<any>(true);
  const [searchTermInput, setSearchTerm] = useState<any>('');
  // The box shows what's typed; the list is fetched once typing pauses.
  const searchTerm = useDebouncedValue(searchTermInput);
  // The create drawer lives in the URL (?new=1), so links from elsewhere can
  // open it and the browser's Back button closes it. Links can also arrive
  // already filtered (?status=draft, from the dashboard).
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<any>(() => searchParams.get('status') || '');
  // How it is being bought: through procurement, or from petty cash.
  const [routeFilter, setRouteFilter] = useState<string>(() => searchParams.get('route') || '');
  // 'incomplete': only requisitions still waiting on detail someone asked for.
  const [specFilter, setSpecFilter] = useState<string>(() => searchParams.get('spec') || '');
  const [selectedRequisition, setSelectedRequisition] = useState<any>(null);
  const [showActionModal, setShowActionModal] = useState<any>(false);
  const [actionType, setActionType] = useState<any>(''); // 'accept' or 'reject'
  const [actionComment, setActionComment] = useState<any>('');
  // Set when the server refuses an approval for want of budget; holds the
  // figures to show the approver so the decision is an informed one.
  const [budgetWarning, setBudgetWarning] = useState<any>(null);
  const [budgetOverrideReason, setBudgetOverrideReason] = useState<string>('');
  const [actionLoading, setActionLoading] = useState<any>(false);
  // Comments are optional to approve or accept; rejecting needs a reason, and
  // so does approving over budget once the figures are on screen.
  const actionValidation = useFormValidation(
    (values: { action: string; comments: string; budgetOverrideReason: string }) =>
      validateRequisitionDecision(values, { overBudget: !!budgetWarning }),
    { action: actionType, comments: actionComment, budgetOverrideReason }
  );
  const commentError = actionValidation.errors.reason || actionValidation.errors.comments;
  const [submittingId, setSubmittingId] = useState<any>(null);
  const [storeRequestedIds, setStoreRequestedIds] = useState<Set<string>>(new Set());
  const [removingItemId, setRemovingItemId] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());
  const createFormRef = useRef<RequisitionFormHandle>(null);
  // The accepted requisition the RFQ drawer is open on, if any.
  const [rfqFor, setRfqFor] = useState<string | null>(null);

  // The Head of Procurement works the procurement list. It also carries their
  // own department's requisitions at every stage (the API adds them), and on
  // those they keep the department head's actions: edit/submit drafts and the
  // pending_hod approval.
  const procHead = isProcurementHead(user);
  const isProcurement = user?.role === 'procurement_officer' || procHead;
  const isDeptHead = user?.role === 'department_head';
  // Stores officers see their department's restocks here; they raise them from Inventory.
  const isStores = user?.role === 'stores_officer';
  const userId = String(user?._id || user?.id || '');
  // Only the requester submits a draft; the API refuses anyone else.
  const isOwner = (req: any) => !!userId && String(req?.requestedBy?._id || req?.requestedBy || '') === userId;
  // The department list sends a count; the procurement list still sends items.
  const itemCountOf = (req: any): number => req?.itemCount ?? req?.items?.length ?? 0;
  const ownDeptId = String(user?.department?._id || user?.department || '');
  const isOwnDept = (req: any) =>
    procHead && !!ownDeptId && String(req?.department?._id || req?.department || '') === ownDeptId;
  // Department-side actions: everyone outside procurement, plus the Head of
  // Procurement on their own department's requisitions.
  const actsAsDepartment = (req: any) => !isProcurement || isOwnDept(req);
  // A department head has two lists, from the menu: their team's, to approve
  // (?view=team, the default), and their own (?view=mine).
  const headView = isDeptHead && !isProcurement;
  const viewFilter: 'all' | 'mine' | 'team' = headView
    ? searchParams.get('view') === 'mine' ? 'mine' : 'team'
    : 'all';
  const canCreate = (!isProcurement || procHead) && !isStores;
  // Say whose each requisition is wherever the list is not just the user's own.
  const showRequester = isProcurement || viewFilter === 'team';
  const createOpen = canCreate && searchParams.get('new') === '1';

  // A head always lands on one of their two lists, so the menu shows which.
  // Raising a requisition belongs with their own.
  useEffect(() => {
    if (!headView || searchParams.get('view')) return;
    setSearchParams(
      (params) => {
        params.set('view', params.get('new') === '1' ? 'mine' : 'team');
        return params;
      },
      { replace: true }
    );
  }, [headView, searchParams]);

  // Switching list starts from the filter the link asks for, if any.
  useEffect(() => {
    setStatusFilter(searchParams.get('status') || '');
  }, [viewFilter]);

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
        return params;
      },
      { replace: true }
    );
  };

  const handleCreated = () => {
    closeCreate();
    // Newest first, so the new requisition is on page one.
    if (page !== 1) setPage(1);
    else fetchRequisitions();
  };

  // Straight to the new RFQ, where its next steps are.
  const handleRfqCreated = (rfqId?: string) => {
    setRfqFor(null);
    if (rfqId) navigate(`/app/rfqs/${rfqId}`);
    else fetchRequisitions();
  };

  useEffect(() => {
    setPage(1);
  }, [searchTerm, statusFilter, viewFilter, routeFilter, specFilter]);

  useEffect(() => {
    fetchRequisitions();
  }, [page, limit, searchTerm, statusFilter, isProcurement, viewFilter, routeFilter, specFilter]);

  const fetchRequisitions = async () => {
    try {
      setLoading(true);
      // Use different endpoint based on role
      const endpoint = isProcurement ? '/procurement/requisitions' : '/department/requisitions';
      const response = await api.get(endpoint, {
        params: {
          search: searchTerm,
          status: statusFilter || undefined,
          route: routeFilter || undefined,
          spec: specFilter || undefined,
          page,
          limit,
          ...(!isProcurement && isDeptHead ? { view: viewFilter } : {})
        }
      });
      if (response.data.success) {
        setRequisitions(response.data.data || []);
        setPagination(parsePagination(response.data.pagination));
      }
    } catch (error: any) {
      console.error('Failed to fetch requisitions:', error);
      showToast('Failed to load requisitions', 'error');
    } finally {
      setLoading(false);
    }
  };

  // A head sending their own requisition on, rather than approving someone else's.
  const sendingOwn = !!selectedRequisition && isOwner(selectedRequisition);

  const handleSubmit = async (id: any, requisition?: any) => {
    if (itemCountOf(requisition) === 0) {
      showToast('At least one item is required before submitting', 'error');
      return;
    }

    try {
      setSubmittingId(id);
      // The server says where it went: to the department head, or, for a
      // head's own, straight on to stores.
      const res = await api.put(`/department/requisitions/${id}/submit`);
      showToast(res.data?.message || 'Requisition submitted', 'success');
      fetchRequisitions();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to submit', 'error');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRequestFromStores = async (requisition: any) => {
    try {
      const storeRequisition = await requestDeliveredItems(requisition);
      showToast(`${storeRequisition?.requisitionNumber || 'Store requisition'} sent to stores`, 'success');
      setStoreRequestedIds((prev) => new Set(prev).add(requisition._id));
      fetchRequisitions();
    } catch (error: any) {
      showToast(error.response?.data?.message || error.message || 'Failed to create store requisition', 'error');
    }
  };

  const handleAction = async () => {
    if (!actionValidation.check()) return;

    try {
      setActionLoading(true);
      // HOD approval gate uses the department endpoints; procurement uses its own
      const endpointMap: any = {
        approve: `/department/requisitions/${selectedRequisition._id}/approve`,
        hod_reject: `/department/requisitions/${selectedRequisition._id}/reject`,
        accept: `/procurement/requisitions/${selectedRequisition._id}/accept`,
        reject: `/procurement/requisitions/${selectedRequisition._id}/reject`
      };
      const endpoint = endpointMap[actionType];
      await api.put(endpoint, {
        comments: actionComment,
        reason: actionComment,
        // Empty unless the approver has confirmed an over-budget approval in
        // the prompt below; the server refuses without it.
        budgetOverrideReason: budgetOverrideReason.trim() || undefined
      });
      showToast(
        actionType === 'approve' ? 'Requisition approved and sent to stores'
          : actionType === 'accept' ? 'Requisition accepted — now create its RFQ'
          : 'Requisition rejected',
        'success'
      );
      setShowActionModal(false);
      if (actionType === 'accept') {
        // Accepting is only ever followed by sourcing, so the RFQ form opens
        // next with the requisition already chosen.
        setRfqFor(selectedRequisition._id);
      }
      setActionComment('');
      setBudgetOverrideReason('');
      setBudgetWarning(null);
      fetchRequisitions();
    } catch (error: any) {
      // The server refuses an over-budget approval until a reason is given.
      // Show what the overrun is and ask for one, rather than a bare error.
      if (error.response?.status === 409 && error.response?.data?.requiresBudgetOverride) {
        setBudgetWarning(error.response.data.budgetCheck || null);
        showToast('This requisition is over budget. A reason is required to approve it.', 'error');
        return;
      }
      if (!actionValidation.fromServer(error)) {
        showToast(error.response?.data?.message || `Failed to ${actionType}`, 'error');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const openActionModal = (req: any, type: any) => {
    setSelectedRequisition(req);
    setActionType(type);
    setActionComment('');
    setBudgetOverrideReason('');
    // Show the position recorded at submission straight away, so an over-budget
    // request is visible before the approver clicks rather than after.
    setBudgetWarning(
      type === 'approve' && req?.budgetCheck?.exceedsBudget ? req.budgetCheck : null
    );
    actionValidation.reset();
    setShowActionModal(true);
  };

  return (
    <div className="p-8">
      <PageHeader
        title={isProcurement ? 'Purchase Requisitions' : isStores ? 'Restock Requests' : viewFilter === 'team' ? 'Team Requisitions' : 'My Requisitions'}
        subtitle={
          isProcurement
            ? 'Accept or reject requisitions from departments'
            : isStores
            ? 'Requests to refill the shelves, raised from Inventory'
            : viewFilter === 'team'
              ? 'Raised by your team, for your approval'
              : headView
                ? 'Requisitions you raised'
                : 'Track your purchase requests'
        }
        bottomSpacing="mb-4"
      />

      {/* Filters */}
      <div className="mb-4">
        <div className="flex flex-col md:flex-row md:items-center gap-4">
          {canCreate && viewFilter !== 'team' && (
            <button
              onClick={openCreate}
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-sm bg-primary text-white rounded-lg font-medium hover:bg-primary-dark transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              New Requisition
            </button>
          )}
          {/* Pushed to the right edge, with or without the button beside it. */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 md:ml-auto">
            <div className="relative w-full sm:w-52">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search requisitions..."
                value={searchTermInput}
                onChange={(e: any) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              />
            </div>
            <FilterSelect
              label="Status"
              size="sm"
              options={[
                { value: '', label: 'All' },
                ...(!isProcurement || procHead ? [{ value: 'draft', label: 'Draft' }] : []),
                ...(!isProcurement || procHead ? [{ value: 'pending_hod', label: 'Pending HOD Approval' }] : []),
                { value: 'pending_acceptance', label: 'Pending Acceptance' },
                { value: 'accepted', label: 'Accepted' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'sourcing', label: 'Sourcing' },
                { value: 'quoted', label: 'Quoted' },
                { value: 'ordered', label: 'Ordered' },
                { value: 'completed', label: 'Completed' }
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
            />
            {!isStores && (
              <FilterSelect
                label="Route"
                size="sm"
                options={[
                  { value: '', label: 'All' },
                  { value: 'procurement', label: 'Procurement' },
                  { value: 'petty_cash', label: 'Petty cash' }
                ]}
                value={routeFilter}
                onChange={setRouteFilter}
              />
            )}
            <FilterSelect
              label="Specification"
              size="sm"
              options={[
                { value: '', label: 'All' },
                { value: 'incomplete', label: 'Needs specification' }
              ]}
              value={specFilter}
              onChange={setSpecFilter}
            />
          </div>
        </div>
      </div>

      {/* Requisitions List */}
      <div>
        <ResponsiveTable>
          <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Requisition</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Title</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap"></th>
                </tr>
              </thead>
              {loading ? (
                <TableSkeleton cols={4} />
              ) : requisitions.length === 0 ? (
                <tbody><tr><td colSpan={4} className="text-center py-12 text-gray-500">
                  <Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p>{isProcurement ? 'No requisitions to process' : 'No requisitions found'}</p>
                  {!isProcurement && (
                    <button onClick={openCreate} className="mt-4 text-primary font-medium hover:underline">
                      Create your first requisition
                    </button>
                  )}
                </td></tr></tbody>
              ) : (
              <tbody>
                {requisitions.map((req: any) => (
                  <tr key={req._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                    <td className="py-2.5 px-3 border-b border-gray-100 whitespace-nowrap align-top">
                      <span className="font-mono text-sm font-medium text-primary">
                        {req.requisitionNumber || `REQ-${req._id.slice(-6).toUpperCase()}`}
                      </span>
                      {req.restock && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-blue-50 text-blue-700 align-middle">
                          Restock
                        </span>
                      )}
                      {req.purchaseRoute === 'petty_cash' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-amber-50 text-amber-700 align-middle">
                          Petty cash
                        </span>
                      )}
                      <p className="text-xs text-gray-400 mt-0.5">{new Date(req.createdAt).toLocaleDateString('en-ZA')}</p>
                    </td>
                    <td className="py-2.5 px-3 border-b border-gray-100 align-top">
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="font-medium text-gray-900 truncate max-w-[18rem]" title={req.title || 'Untitled'}>
                          {req.title || 'Untitled'}
                        </p>
                        {/* Only priorities that change what someone does next earn a chip. */}
                        {(req.priority === 'high' || req.priority === 'urgent') && (
                          <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium capitalize ${priorityColors[req.priority]}`}>
                            {req.priority}
                          </span>
                        )}
                        <SpecFlagBadge show={req.specIncomplete} className="shrink-0" />
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5 truncate max-w-[22rem]">
                        {[
                          showRequester
                            ? (isOwner(req) ? 'You' : [req.requestedBy?.firstName, req.requestedBy?.lastName].filter(Boolean).join(' '))
                            : null,
                          req.department?.name,
                          `${itemCountOf(req)} ${itemCountOf(req) === 1 ? 'item' : 'items'}`
                        ].filter(Boolean).join(' · ')}
                      </p>
                      {/* Stores sent it to one officer: theirs to accept, shown so the Head of Procurement knows whose it is. */}
                      {req.assignedOfficer && (
                        <p className="text-xs text-primary mt-0.5">
                          Assigned to{' '}
                          {String(req.assignedOfficer._id) === userId
                            ? 'you'
                            : `${req.assignedOfficer.firstName} ${req.assignedOfficer.lastName}`}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 border-b border-gray-100 whitespace-nowrap align-top">
                      {(() => {
                        const stage = journeyStatus(req);
                        return (
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-medium ${stage.className}`}
                            title={stage.hint || undefined}
                          >
                            {stage.label}
                          </span>
                        );
                      })()}
                      <WaitingBadge requisition={req} className="mt-1 flex w-fit" />
                    </td>
                    <td className="py-2.5 px-3 border-b border-gray-100 align-top">
                      <div className="flex items-center justify-end gap-2">
                        {/* Department Head Actions */}
                        {actsAsDepartment(req) && isOwner(req) && req.status === 'draft' && (
                          <>
                            <button
                              onClick={() => handleSubmit(req._id, req)}
                              disabled={submittingId === req._id || itemCountOf(req) === 0}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title={
                                itemCountOf(req) === 0
                                  ? 'Add at least one item before submitting'
                                  : 'Submit for Acceptance'
                              }
                            >
                              {submittingId === req._id ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>Submitting...</span>
                                </>
                              ) : (
                                <>
                                  <Send className="h-3 w-3" />
                                  <span>Submit</span>
                                </>
                              )}
                            </button>
                          </>
                        )}

                        {/* A head's own requisition needs no other department approval;
                            submitting sends it to stores. One submitted before
                            that is sent on from here. */}
                        {isDeptHead && actsAsDepartment(req) && req.status === 'pending_hod' && isOwner(req) && (
                          <button
                            onClick={() => openActionModal(req, 'approve')}
                            className="px-2 py-1 text-xs bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors whitespace-nowrap"
                          >
                            Send to Stores
                          </button>
                        )}

                        {/* HOD approval gate, for the team's requisitions */}
                        {isDeptHead && actsAsDepartment(req) && req.status === 'pending_hod' && !isOwner(req) && (
                          <>
                            <button
                              onClick={() => openActionModal(req, 'approve')}
                              className="px-2 py-1 text-xs bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => openActionModal(req, 'hod_reject')}
                              className="px-2 py-1 text-xs border border-red-200 text-red-700 rounded-lg hover:bg-red-50 transition-colors"
                            >
                              Reject
                            </button>
                          </>
                        )}

                        {/* Procurement Actions */}
                        {isProcurement && req.status === 'pending_acceptance' && (
                          <>
                            <button
                              onClick={() => openActionModal(req, 'accept')}
                              className="px-2 py-1 text-xs bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                            >
                              Accept
                            </button>
                            <button
                              onClick={() => openActionModal(req, 'reject')}
                              className="px-2 py-1 text-xs border border-red-200 text-red-700 rounded-lg hover:bg-red-50 transition-colors"
                            >
                              Reject
                            </button>
                          </>
                        )}

                        {/* A petty cash requisition is bought, not sourced. */}
                        {isProcurement && req.status === 'accepted' && req.purchaseRoute !== 'petty_cash' && (
                          <button
                            onClick={() => setRfqFor(req._id)}
                            className="px-2 py-1 text-xs bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors whitespace-nowrap"
                          >
                            Create RFQ
                          </button>
                        )}

                        {isDeptHead && actsAsDepartment(req) && !req.restock && req.itemsDeliveredToStores && !req.itemsCollected &&
                          !storeRequestedIds.has(req._id) && !OPEN_STORE_REQUISITION.includes(req.storeRequisition?.status) && (
                          <button
                            onClick={() => handleRequestFromStores(req)}
                            className="px-2 py-1 text-xs border border-primary rounded bg-primary hover:bg-primary-dark text-white transition-colors whitespace-nowrap"
                          >
                            Req. from Stores
                          </button>
                        )}
                        {/* Last, so View sits at the same place in every row. */}
                        <ViewButton
                          size="xs"
                          showIcon={false}
                          onClick={() => navigate(`/app/requisitions/${req._id}`)}
                        />
                      </div>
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
          itemLabel="requisitions"
        />}
      </div>

      {/* Accept/Reject Action Modal */}
      <Modal
        isOpen={showActionModal}
        onClose={() => setShowActionModal(false)}
        title={
          actionType === 'approve' && sendingOwn ? 'Send to Stores'
            : actionType === 'approve' ? 'Approve Requisition'
            : actionType === 'accept' ? 'Accept Requisition'
            : 'Reject Requisition'
        }
      >
        <div ref={actionValidation.formRef} className="space-y-4">
          <div className="p-4 bg-gray-50 rounded-xl">
            <p className="text-sm text-gray-600">
              {actionType === 'approve' && sendingOwn
                ? 'As department head, your own requisition needs no other department approval. It goes to Stores for an availability check.'
                : actionType === 'approve'
                ? 'You are about to approve this requisition. It will be forwarded to Stores for an availability check.'
                : actionType === 'accept'
                ? 'You are about to accept this requisition. The RFQ form opens next, with this requisition already selected.'
                : 'You are about to reject this requisition. The requester will be notified.'}
            </p>
          </div>

          {/* Budget position. Shown before the approver acts, with the figures
              that make the overrun concrete rather than just a warning word. */}
          {budgetWarning && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4">
              <p className="text-sm font-semibold text-red-800">
                Over budget — {budgetWarning.departmentName || 'this department'} FY{budgetWarning.fiscalYear}
              </p>
              <dl className="mt-3 space-y-1 text-sm text-red-900">
                <div className="flex justify-between gap-4">
                  <dt className="text-red-700">Available before this request</dt>
                  <dd className="tabular-nums font-medium">
                    {formatCurrency(Number(budgetWarning.availableBefore || 0), budgetWarning.currency || getCurrentSbuCurrency())}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-red-700">This request</dt>
                  <dd className="tabular-nums font-medium">
                    {formatCurrency(Number(budgetWarning.requestAmount || 0), budgetWarning.currency || getCurrentSbuCurrency())}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 border-t border-red-200 pt-1">
                  <dt className="text-red-700">Would be over by</dt>
                  <dd className="tabular-nums font-bold">
                    {formatCurrency(Math.abs(Number(budgetWarning.availableAfter || 0)), budgetWarning.currency || getCurrentSbuCurrency())}
                  </dd>
                </div>
              </dl>

              <label htmlFor="budget-override-reason" className="mt-4 block text-sm font-medium text-red-800">
                Reason for approving over budget <span className="text-red-600">(required)</span>
              </label>
              <textarea
                id="budget-override-reason"
                value={budgetOverrideReason}
                onChange={(e: any) => setBudgetOverrideReason(e.target.value)}
                rows={2}
                maxLength={TEXT_LIMITS.long}
                className="mt-1 w-full px-3 py-2 border border-red-300 rounded-lg text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 bg-white"
                placeholder="e.g. Emergency plant breakdown, approved verbally by COO"
                {...actionValidation.invalid('budgetOverrideReason')}
              />
              <FieldError message={actionValidation.errors.budgetOverrideReason} />
              <p className="mt-2 text-xs text-red-700">
                This is recorded against the requisition and Finance is notified.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="requisition-action-comment" className="block text-sm font-medium text-gray-700 mb-2">
              {actionType === 'approve' || actionType === 'accept' ? 'Comments (Optional)' : 'Reason for Rejection (Required)'}
            </label>
            <textarea
              id="requisition-action-comment"
              value={actionComment}
              onChange={(e: any) => setActionComment(e.target.value)}
              rows={3}
              maxLength={TEXT_LIMITS.long}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
              placeholder={actionType === 'approve' || actionType === 'accept' ? 'Add any comments...' : 'Please provide a reason...'}
              {...(commentError ? { 'aria-invalid': true as const } : {})}
            />
            <FieldError message={commentError} />
          </div>

          <ModalFooter>
            <button
              onClick={() => setShowActionModal(false)}
              className="flex-1 py-2.5 border border-gray-200 rounded-xl font-medium hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={handleAction}
              disabled={actionLoading}
              className={`flex-1 py-2.5 rounded-xl font-medium transition-colors ${
                budgetWarning
                  ? 'border border-red-200 text-red-700 hover:bg-red-50'
                  : actionType === 'approve' || actionType === 'accept'
                  ? 'bg-primary text-white hover:bg-primary-dark'
                  : 'border border-red-200 text-red-700 hover:bg-red-50'
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {actionLoading ? (
                <Loader2 className="h-5 w-5 animate-spin mx-auto" />
              ) : budgetWarning ? (
                'Approve over budget'
              ) : actionType === 'approve' ? (
                sendingOwn ? 'Send to Stores' : 'Approve'
              ) : actionType === 'accept' ? (
                'Accept'
              ) : (
                'Reject'
              )}
            </button>
          </ModalFooter>
        </div>
      </Modal>

      <Drawer
        isOpen={createOpen}
        // The form decides: it offers to save a draft before anything is lost.
        onClose={() => createFormRef.current?.requestClose()}
        title="New Requisition"
      >
        <RequisitionForm ref={createFormRef} onCancel={closeCreate} onSaved={handleCreated} />
      </Drawer>

      <CreateRFQDrawer
        isOpen={!!rfqFor}
        requisitionId={rfqFor}
        onClose={() => setRfqFor(null)}
        onSaved={handleRfqCreated}
      />
    </div>
  );
}
