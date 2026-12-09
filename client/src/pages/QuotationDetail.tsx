import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { procurementAPI } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import {
  TEXT_LIMITS,
  isProcurementHead,
  validateQuotationRejection,
  validateQuotationRevisionRequest,
  validateQuotationSelection,
  validateQuotationWaiver
} from '@fossil/shared';
import PageHeader from '../components/PageHeader';
import FieldError from '../components/FieldError';
import { useFormValidation } from '../lib/useFormValidation';
import EquipmentDetailsView from '../components/EquipmentDetailsView';
import { DeptHodStepPanel } from '../components/DeptHodStep';
import {
  FileText, 
  CheckCircle,
  XCircle,
  Clock,
  Loader2,
  DollarSign,
  ShoppingCart,
  Send,
  Package,
  ShieldCheck,
  UserCheck,
  Circle
} from 'lucide-react';
import Modal, { ModalFooter } from '../components/Modal';
import { CreatePurchaseOrderDrawer } from '../components/PurchaseOrderForm';

const statusColors: any = {
  draft: 'bg-gray-100 text-gray-700',
  submitted: 'bg-blue-100 text-blue-700',
  under_review: 'bg-purple-100 text-purple-700',
  accepted: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
  expired: 'bg-amber-100 text-amber-700'
};

/** PRAZ-aligned reasons for waiving the minimum-3-quotation requirement.
 *  Values must match the RFQ.quotationWaiver.waiverType enum on the API. */
const WAIVER_TYPES: { value: string; label: string }[] = [
  { value: 'single_source', label: 'Single/sole source — only one capable supplier' },
  { value: 'no_quotes', label: 'Insufficient quotations received' },
  { value: 'service_agreement', label: 'Existing service agreement' },
  { value: 'approved_contract', label: 'Approved framework / contract' },
  { value: 'unique_product', label: 'Unique / proprietary product' },
  { value: 'custom_manufacture', label: 'Custom manufacture / bespoke item' },
  { value: 'coo_directed', label: 'COO directed procurement' },
  { value: 'coo_instruction', label: 'COO written instruction' },
  { value: 'other', label: 'Other (state reason below)' }
];

/** One row of the acceptance-authorization checklist.
 *  Defined at module scope so it keeps a stable component identity — declaring it
 *  inside the page body would remount its children (and drop input focus) on every
 *  keystroke. */
function Step({ done, title, children }: any) {
  return (
    <div className="flex gap-3">
      <div className="mt-0.5">
        {done ? (
          <CheckCircle className="h-5 w-5 text-green-600" />
        ) : (
          <Circle className="h-5 w-5 text-gray-300" />
        )}
      </div>
      <div className="flex-1">
        <p className={`text-sm font-medium ${done ? 'text-gray-900' : 'text-gray-700'}`}>{title}</p>
        {children}
      </div>
    </div>
  );
}


export default function QuotationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  // The COO reaches this page only to approve a waiver; every other control on
  // it is procurement's, and the quotations list is not theirs to go back to.
  const isProcurement = user?.role === 'procurement_officer' || isProcurementHead(user);
  const backTo = isProcurement ? '/app/quotations' : '/app';
  const backLabel = isProcurement ? 'Back to Quotations' : 'Back to Dashboard';
  const { showToast } = useToast();
  const [loading, setLoading] = useState<any>(true);
  const [quotation, setQuotation] = useState<any>(null);
  const [sealedInfo, setSealedInfo] = useState<any>(null);
  const [closingRfq, setClosingRfq] = useState<any>(false);
  const [hodJustification, setHodJustification] = useState<any>('');
  // Re-opens the selection form on a quotation that is already selected but
  // not yet authorized, so someone else can take the selection over.
  const [changingSelection, setChangingSelection] = useState<boolean>(false);
  const [waiverReason, setWaiverReason] = useState<any>('');
  const [waiverType, setWaiverType] = useState<string>('');
  const [approvingWaiver, setApprovingWaiver] = useState<any>(false);
  const [authorizing, setAuthorizing] = useState<any>(false);
  const [showAcceptModal, setShowAcceptModal] = useState<any>(false);
  const [showRejectModal, setShowRejectModal] = useState<any>(false);
  const [rejectReason, setRejectReason] = useState<any>('');
  const [rejectComments, setRejectComments] = useState<any>('');
  const [showReviseModal, setShowReviseModal] = useState<any>(false);
  const [reviseReason, setReviseReason] = useState<any>('');
  const [reviseTarget, setReviseTarget] = useState<any>('');
  const [processing, setProcessing] = useState<any>(false);
  const [showCreatePOModal, setShowCreatePOModal] = useState<any>(false);
  const complianceRef = useRef<HTMLDivElement>(null);

  // One check per form on this page, shared with the API.
  const waiverForm = useFormValidation(validateQuotationWaiver, { waiverType, reason: waiverReason });
  const selectionForm = useFormValidation(validateQuotationSelection, {
    quotationId: quotation?._id,
    justification: hodJustification
  });
  const rejectForm = useFormValidation(validateQuotationRejection, { reason: rejectReason, comments: rejectComments });
  const reviseForm = useFormValidation(validateQuotationRevisionRequest, { reason: reviseReason, targetNote: reviseTarget });

  useEffect(() => {
    fetchQuotation();
  }, [id]);

  const fetchQuotation = async () => {
    try {
      setLoading(true);
      setSealedInfo(null);
      const response = await procurementAPI.getQuotation(id);
      if (response.data.success) {
        setQuotation(response.data.data);
      }
    } catch (error: any) {
      console.error('Error fetching quotation:', error);
      if (error.response?.data?.sealed) {
        setSealedInfo(error.response.data);
        setQuotation(null);
        return;
      }
      showToast(error.response?.data?.message || 'Failed to load quotation details', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCloseRfq = async () => {
    if (!sealedInfo?.rfqId) return;
    try {
      setClosingRfq(true);
      const res = await procurementAPI.closeRFQ(sealedInfo.rfqId);
      showToast(res.data.message || 'RFQ closed — bids are now visible', 'success');
      await fetchQuotation();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to close RFQ', 'error');
    } finally {
      setClosingRfq(false);
    }
  };

  const handleHodSelect = async () => {
    if (!selectionForm.check()) return;
    try {
      setAuthorizing(true);
      const res = await procurementAPI.selectQuotation(quotation.rfq._id, {
        quotationId: quotation._id,
        justification: hodJustification.trim()
      });
      // The API names the next step: the requesting department head's approval when one applies.
      showToast(
        res?.data?.message ||
          (isProcurementHead(user)
            ? 'Quotation selected. A procurement officer must confirm it before you can authorize it.'
            : 'Quotation selected. Waiting for the Head of Procurement to authorize.'),
        'success'
      );
      setHodJustification('');
      setChangingSelection(false);
      selectionForm.reset();
      fetchQuotation();
    } catch (error: any) {
      if (!selectionForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to select quotation', 'error');
      }
    } finally {
      setAuthorizing(false);
    }
  };

  const handleApproveWaiver = async () => {
    if (!waiverForm.check()) return;
    if (!quotation?.rfq?._id) return;

    try {
      setApprovingWaiver(true);
      await procurementAPI.approveQuotationWaiver(quotation.rfq._id, {
        reason: waiverReason.trim(),
        waiverType
      });
      showToast('Quotation waiver approved', 'success');
      setWaiverReason('');
      setWaiverType('');
      waiverForm.reset();
      fetchQuotation();
    } catch (error: any) {
      if (!waiverForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to approve waiver', 'error');
      }
    } finally {
      setApprovingWaiver(false);
    }
  };

  const handlePmAuthorize = async () => {
    try {
      setAuthorizing(true);
      await procurementAPI.authorizeQuotation(quotation.rfq._id, {
        quotationId: quotation._id
      });
      showToast('Quotation authorized. Ready for acceptance.', 'success');
      fetchQuotation();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to authorize quotation', 'error');
    } finally {
      setAuthorizing(false);
    }
  };

  const handleAccept = async () => {
    try {
      setProcessing(true);
      await procurementAPI.acceptQuotation(id, {});
      showToast('Quotation accepted successfully', 'success');
      setShowAcceptModal(false);
      fetchQuotation();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to accept quotation', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!rejectForm.check()) return;

    try {
      setProcessing(true);
      await procurementAPI.rejectQuotation(id, {
        reason: rejectReason,
        comments: rejectComments
      });
      showToast('Quotation rejected successfully', 'success');
      setShowRejectModal(false);
      setRejectReason('');
      setRejectComments('');
      fetchQuotation();
    } catch (error: any) {
      if (!rejectForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to reject quotation', 'error');
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleRequestRevision = async () => {
    if (!reviseForm.check()) return;
    try {
      setProcessing(true);
      await procurementAPI.requestQuotationRevision(id, {
        reason: reviseReason,
        targetNote: reviseTarget
      });
      showToast('Price revision requested — supplier notified', 'success');
      setShowReviseModal(false);
      setReviseReason('');
      setReviseTarget('');
      fetchQuotation();
    } catch (error: any) {
      if (!reviseForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to request revision', 'error');
      }
    } finally {
      setProcessing(false);
    }
  };

  // The new order's own page is where it is submitted for approval.
  const handlePOCreated = (poId?: string) => {
    setShowCreatePOModal(false);
    if (poId) navigate(`/app/purchase-orders/${poId}`);
    else fetchQuotation();
  };

  if (loading) {
    return (
      <div className="p-8">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 text-primary animate-spin" />
        </div>
      </div>
    );
  }

  if (sealedInfo) {
    return (
      <div className="p-8 max-w-2xl">
        <PageHeader
          backTo={backTo}
          backLabel={backLabel}
          title="Bid is sealed"
        />
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 text-center">
          <Clock className="h-12 w-12 text-amber-500 mx-auto mb-4" />
          <p className="text-sm text-amber-800 mb-2">
            {sealedInfo.message}
          </p>
          {sealedInfo.rfqNumber && (
            <p className="text-sm text-gray-600 mb-6">
              RFQ: <span className="font-mono font-medium">{sealedInfo.rfqNumber}</span>
              {sealedInfo.submissionDeadline && (
                <> · Deadline: {new Date(sealedInfo.submissionDeadline).toLocaleString('en-ZA')}</>
              )}
            </p>
          )}
          {isProcurement && (
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                onClick={handleCloseRfq}
                disabled={closingRfq}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl font-medium hover:bg-primary-dark transition-colors disabled:opacity-50"
              >
                {closingRfq ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                Close RFQ &amp; Reveal Bids
              </button>
              {sealedInfo.rfqId && (
                <button
                  type="button"
                  onClick={() => navigate(`/app/rfqs/${sealedInfo.rfqId}`)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-primary text-primary bg-white rounded-xl font-medium hover:bg-primary/5 transition-colors"
                >
                  View RFQ
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!quotation) {
    return (
      <div className="p-8">
        <div className="text-center py-12">
          <p className="text-gray-500">Quotation not found</p>
        </div>
      </div>
    );
  }

  const currency = quotation.currency || getCurrentSbuCurrency();
  const shortDate = (value: any) => new Date(value).toLocaleDateString('en-ZA');
  // Who quoted, against what, and on which terms. The number and status are in
  // the header already, and terms the supplier left blank are left out.
  const facts: Array<{ label: string; value: React.ReactNode; sub?: string }> = [
    ...(quotation.supplier
      ? [{
          label: 'Supplier',
          value: quotation.supplier.companyName,
          sub: quotation.supplier.contactEmail || quotation.supplier.contactPhone
        }]
      : []),
    ...(quotation.rfq
      ? [{
          label: 'RFQ',
          value: (
            <button type="button" onClick={() => navigate(`/app/rfqs/${quotation.rfq._id}`)} className="text-primary hover:underline">
              {quotation.rfq.rfqNumber}
            </button>
          ),
          sub: quotation.rfq.title || quotation.rfq.description
        }]
      : []),
    { label: 'Total', value: formatCurrency(quotation.totalAmount || 0, currency) },
    ...(quotation.deliveryPeriod ? [{ label: 'Delivery', value: `${quotation.deliveryPeriod} days` }] : []),
    ...(quotation.paymentTerms ? [{ label: 'Payment terms', value: quotation.paymentTerms }] : []),
    ...(quotation.validUntil ? [{ label: 'Valid until', value: shortDate(quotation.validUntil) }] : []),
    ...(quotation.submittedAt || quotation.submittedBy
      ? [{
          label: 'Submitted',
          value: quotation.submittedAt ? shortDate(quotation.submittedAt) : '—',
          sub: quotation.submittedBy ? `${quotation.submittedBy.firstName} ${quotation.submittedBy.lastName}` : undefined
        }]
      : [])
  ];

  return (
    <div className="p-8">
      <PageHeader
        backTo={backTo}
        backLabel={backLabel}
        title="Quotation"
        subtitle={`#${quotation.quotationNumber}`}
        bottomSpacing="mb-4"
        actions={
          <>
            <span className={`px-4 py-2 rounded-full text-sm font-medium ${statusColors[quotation.status]}`}>
              {quotation.status?.replace(/_/g, ' ').replace(/\b\w/g, (l: any) => l.toUpperCase())}
            </span>
            {isProcurement && (quotation.status === 'submitted' || quotation.status === 'under_review') && (
              <>
                <button
                  onClick={() => setShowAcceptModal(true)}
                  disabled={!quotation.compliance?.fullyAuthorized}
                  title={
                    quotation.compliance?.fullyAuthorized
                      ? 'Accept this quotation'
                      : 'Complete the selection and Head of Procurement authorization first'
                  }
                  className="flex items-center gap-2 bg-primary hover:bg-primary-dark text-white text-sm font-medium py-2 px-4 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle className="h-4 w-4" />
                  Accept
                </button>
                <button
                  onClick={() => {
                    reviseForm.reset();
                    setShowReviseModal(true);
                  }}
                  title="Ask the supplier to submit a revised (lower) price"
                  className="flex items-center gap-2 bg-primary hover:bg-primary-dark text-white text-sm font-medium py-2 px-4 rounded-lg transition-colors"
                >
                  <DollarSign className="h-4 w-4" />
                  Request Revision
                </button>
                <button
                  onClick={() => {
                    rejectForm.reset();
                    setShowRejectModal(true);
                  }}
                  className="flex items-center gap-2 border border-red-200 text-red-700 hover:bg-red-50 text-sm font-medium py-2 px-4 rounded-lg transition-colors"
                >
                  <XCircle className="h-4 w-4" />
                  Reject
                </button>
              </>
            )}
            {quotation.status === 'revision_requested' && (
              <span className="flex items-center gap-2 bg-amber-50 text-amber-700 border border-amber-200 font-medium py-2 px-4 rounded-xl text-sm">
                <DollarSign className="h-4 w-4" />
                Awaiting supplier's revised price
              </span>
            )}
            {isProcurement && quotation.status === 'accepted' && !quotation.existingPurchaseOrder && (
              <button
                onClick={() => setShowCreatePOModal(true)}
                className="flex items-center gap-2 bg-primary hover:bg-primary-dark text-white font-medium px-4 py-2 text-sm rounded-lg transition-colors"
              >
                <ShoppingCart className="h-4 w-4" />
                Create Purchase Order
              </button>
            )}
            {isProcurement && quotation.existingPurchaseOrder && (
              <a
                href={`/app/purchase-orders/${quotation.existingPurchaseOrder._id}`}
                className="flex items-center gap-2 bg-primary hover:bg-primary-dark text-white font-medium px-4 py-2 text-sm rounded-lg transition-colors"
              >
                <ShoppingCart className="h-4 w-4" />
                View Purchase Order
              </a>
            )}
          </>
        }
      />


      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 mb-5">
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7 gap-x-6 gap-y-3 px-5 py-4">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-[11px] uppercase tracking-wide text-gray-400">{fact.label}</dt>
              <dd className="mt-0.5 text-sm font-medium text-gray-900 truncate" title={typeof fact.value === 'string' ? fact.value : undefined}>
                {fact.value}
              </dd>
              {fact.sub && <dd className="text-xs text-gray-500 truncate" title={fact.sub}>{fact.sub}</dd>}
            </div>
          ))}
        </dl>
      </section>

      {/* Acceptance compliance workflow */}
      {quotation.compliance && quotation.status !== 'accepted' && quotation.status !== 'rejected' && (
        (() => {
          const c = quotation.compliance;
          const role = user?.role;
          const procurementHead = isProcurementHead(user);
          // Procurement selects the winner; the Head of Procurement authorizes it,
          // so the officer who chose is never the one who signs it off.
          const canSelect = role === 'procurement_officer' || procurementHead;
          const canPmAuthorize = procurementHead;
          const canApproveWaiver = procurementHead || role === 'coo';
          // The Head of Procurement's own selection cannot be authorized until
          // someone else confirms it, so for anyone who can, the form is open
          // straight away rather than behind a button.
          const confirmNeeded =
            c.hodSelected && !c.pmAuthorized && !c.selectionLocked && c.selectedByProcurementHead && !c.selectedByMe && canSelect;
          const showSelectionForm = (!c.hodSelected || changingSelection || confirmNeeded) && canSelect;
          const reqDeptName = c.requestingDepartment?.name;
          const missingSteps: string[] = [];
          if (!c.minQuotationsMet) missingSteps.push('at least 3 quotations (or a waiver)');
          if (!c.hodSelected) missingSteps.push('procurement selection with justification');
          // The requesting department head approves the selection before the Head of Procurement authorizes.
          const deptHod = c.deptHod && c.deptHod.state !== 'none' ? c.deptHod : null;
          const deptHodBlocks = Boolean(c.hodSelected && deptHod && !deptHod.satisfied);
          if (!c.hodSelected || deptHodBlocks) missingSteps.push('requesting department head approval');
          if (!c.pmAuthorized) missingSteps.push('Head of Procurement authorization');
          return (
            <div ref={complianceRef} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 mb-6 scroll-mt-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-1 flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-primary" />
                Acceptance Authorization
              </h2>
              <p className="text-xs text-gray-500 mb-3">
                Complete every step below before Accept is enabled.
              </p>
              {!c.fullyAuthorized && missingSteps.length > 0 && (
                <div className="mb-5 p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
                  <span className="font-medium">Accept is blocked until: </span>
                  {missingSteps.join(' → ')}
                </div>
              )}

              <div className="space-y-5">
                <Step
                  done={c.minQuotationsMet}
                  title={`Minimum 3 competitive quotations${c.waived ? ' (waived)' : ''}`}
                >
                  <p className="text-xs text-gray-500 mt-0.5">
                    {c.quotationCount} quotation{c.quotationCount === 1 ? '' : 's'} on this RFQ
                    {!c.minQuotationsMet && ' — need at least 3 or an approved waiver'}
                  </p>
                  {!c.minQuotationsMet && !c.waived && canApproveWaiver && (
                    <div ref={waiverForm.formRef} className="mt-2 space-y-2">
                      <div>
                        <select
                          value={waiverType}
                          onChange={(e: any) => setWaiverType(e.target.value)}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                          {...waiverForm.invalid('waiverType')}
                        >
                          <option value="">Select waiver type…</option>
                          {WAIVER_TYPES.map((w) => (
                            <option key={w.value} value={w.value}>{w.label}</option>
                          ))}
                        </select>
                        <FieldError message={waiverForm.errors.waiverType} />
                      </div>
                      <div>
                        <textarea
                          value={waiverReason}
                          onChange={(e: any) => setWaiverReason(e.target.value)}
                          rows={2}
                          placeholder="Justification for waiving the 3-quotation requirement..."
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                          maxLength={TEXT_LIMITS.long}
                          {...waiverForm.invalid('reason')}
                        />
                        <FieldError message={waiverForm.errors.reason} />
                      </div>
                      <button
                        type="button"
                        onClick={handleApproveWaiver}
                        disabled={approvingWaiver}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-primary rounded-xl hover:bg-primary-dark transition-colors disabled:opacity-50"
                      >
                        {approvingWaiver ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                        Approve waiver
                      </button>
                    </div>
                  )}
                </Step>

                <Step
                  done={c.hodSelected}
                  title={
                    reqDeptName
                      ? `Procurement selection — for ${reqDeptName}`
                      : 'Procurement selection with justification'
                  }
                >
                  {c.hodSelected && (
                    <div className="mt-0.5 space-y-1">
                      <p className="text-xs text-gray-500">
                        {c.selectedBy?.name ? `Selected by ${c.selectedBy.name}${c.selectedByMe ? ' (you)' : ''}. ` : ''}
                        Justification: {c.hodJustification}
                      </p>
                      {confirmNeeded && (
                        <p className="text-xs text-amber-700">
                          The Head of Procurement made this selection, so they cannot also authorize it. Confirm it
                          under your own name, with your justification, and they can.
                        </p>
                      )}
                      {!c.pmAuthorized && !c.selectionLocked && canSelect && !c.selectedByMe && !changingSelection && !confirmNeeded && (
                        <button
                          type="button"
                          onClick={() => setChangingSelection(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-primary border border-primary/40 rounded-lg hover:bg-primary/5 transition-colors"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Change selection
                        </button>
                      )}
                    </div>
                  )}
                  {!c.hodSelected && c.selectionLocked ? (
                    <p className="text-xs text-gray-500 mt-0.5">
                      {c.pmAuthorized
                        ? 'Not needed: a waiver was approved and this quotation was authorized directly.'
                        : 'Another quotation on this RFQ has been authorized, so the selection cannot change.'}
                    </p>
                  ) : showSelectionForm ? (
                    <div ref={selectionForm.formRef} className="mt-2 space-y-2">
                      {procurementHead && !c.waived && (
                        <p className="text-xs text-gray-500">
                          If you select it yourself, you cannot also authorize it: a procurement officer will need to
                          confirm your selection first.
                        </p>
                      )}
                      <div>
                        <textarea
                          value={hodJustification}
                          onChange={(e: any) => setHodJustification(e.target.value)}
                          rows={2}
                          placeholder="Justification for selecting this quotation (required)"
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                          maxLength={TEXT_LIMITS.long}
                          {...selectionForm.invalid('justification')}
                        />
                        <FieldError message={selectionForm.errors.justification || selectionForm.errors.quotationId} />
                      </div>
                      <button
                        type="button"
                        onClick={handleHodSelect}
                        disabled={authorizing || !c.minQuotationsMet}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
                      >
                        {authorizing ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                        {confirmNeeded ? 'Confirm this selection' : 'Select this quotation'}
                      </button>
                      {changingSelection && (
                        <button
                          type="button"
                          onClick={() => { setChangingSelection(false); setHodJustification(''); selectionForm.reset(); }}
                          className="ml-2 px-3 py-2 text-sm text-gray-600 hover:text-gray-900"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  ) : !c.hodSelected ? (
                    <p className="text-xs text-amber-600 mt-0.5">
                      Waiting for procurement to select this quotation with a justification.
                    </p>
                  ) : null}
                </Step>

                <Step
                  done={Boolean(deptHod?.satisfied)}
                  title={reqDeptName ? `Approval by the head of ${reqDeptName}` : 'Requesting department head approval'}
                >
                  {deptHod ? (
                    <div className="mt-2"><DeptHodStepPanel step={deptHod} title="Department head's decision" /></div>
                  ) : (
                    <p className="text-xs text-gray-500 mt-0.5">
                      Once procurement selects this quotation, the head of the requesting department approves or rejects it.
                    </p>
                  )}
                </Step>

                <Step done={c.pmAuthorized} title="Head of Procurement authorization">
                  {c.pmAuthorized ? (
                    <p className="text-xs text-gray-500 mt-0.5">Authorized.</p>
                  ) : canPmAuthorize && deptHodBlocks ? (
                    <p className="text-xs text-amber-700 mt-0.5">
                      {deptHod?.state === 'rejected'
                        ? 'The department head rejected this selection. Procurement must select again before you can authorize.'
                        : 'You can authorize once the requesting department head approves this selection.'}
                    </p>
                  ) : canPmAuthorize && c.hodSelected && c.selectedByMe ? (
                    <p className="text-xs text-amber-700 mt-0.5">
                      You selected this quotation, so you cannot also authorize it. A procurement officer can confirm
                      the selection under step 2, and then you can authorize it.
                    </p>
                  ) : canPmAuthorize ? (
                    <div className="mt-2 space-y-2">
                      {/* With an approved waiver, a selection is not required and
                          the PM may authorize directly. */}
                      {c.waived ? (
                        <p className="text-xs text-gray-500">
                          {c.hodSelected || !c.requestingDepartment
                            ? 'Waiver approved — you can authorize directly without a selection.'
                            : `Waiver approved. The quotation must still be selected (step 2) and approved by the head of ${reqDeptName || 'the requesting department'} before you authorize.`}
                        </p>
                      ) : !c.hodSelected ? (
                        <p className="text-xs text-amber-600">
                          Select this quotation (step 2) before you can authorize it.
                        </p>
                      ) : null}
                      <button
                        type="button"
                        onClick={handlePmAuthorize}
                        disabled={authorizing || (!c.hodSelected && !c.waived)}
                        title={
                          !c.hodSelected && !c.waived
                            ? 'Select this quotation first'
                            : 'Authorize as Head of Procurement'
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
                      >
                        {authorizing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                        Authorize as Head of Procurement
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-600 mt-0.5">Waiting for the Head of Procurement to authorize.</p>
                  )}
                </Step>
              </div>

              {c.fullyAuthorized && (
                <div className="mt-5 p-3 bg-green-50 border border-green-200 rounded-xl text-sm text-green-700 flex items-center gap-2">
                  <CheckCircle className="h-4 w-4" />
                  Fully authorized — you can now accept this quotation.
                </div>
              )}
            </div>
          );
        })()
      )}

      {/* Items and notes */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
        {quotation.items && quotation.items.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold text-gray-900 mb-3">Quoted items</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Description</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Quantity</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Unit</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Unit Price</th>
                    <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {quotation.items.map((item: any, index: any) => (
                    <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                      <td className="py-2 px-3 border-b border-gray-100">
                        <p className="font-medium text-gray-900">{item.description}</p>
                        {item.specifications && (
                          <p className="text-xs text-gray-500 mt-1">{item.specifications}</p>
                        )}
                        {item.brand && (
                          <p className="text-xs text-gray-500 mt-1">Brand: {item.brand}</p>
                        )}
                        {item.isAlternative && (
                          <div className="mt-1.5 p-2 bg-amber-50 border border-amber-200 rounded-lg">
                            <p className="text-xs font-medium text-amber-800">
                              Alternative offered — not the exact part requested
                            </p>
                            {item.alternativeDescription && (
                              <p className="text-xs text-amber-700 mt-0.5">
                                {item.alternativeDescription}
                              </p>
                            )}
                            {item.alternativePartNumber && (
                              <p className="text-xs text-amber-700">
                                Part number: {item.alternativePartNumber}
                              </p>
                            )}
                          </div>
                        )}
                        <EquipmentDetailsView attachments={item.attachments} compact />
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-right text-gray-900">{item.quantity}</td>
                      <td className="py-2 px-3 border-b border-gray-100 text-right text-gray-900">{item.unit}</td>
                      <td className="py-2 px-3 border-b border-gray-100 text-right text-gray-900">
                        {formatCurrency(item.unitPrice || 0, quotation.currency || getCurrentSbuCurrency())}
                      </td>
                      <td className="py-2 px-3 border-b border-gray-100 text-right font-medium text-gray-900">
                        {formatCurrency((item.quantity || 0) * (item.unitPrice || 0), quotation.currency || getCurrentSbuCurrency())}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50">
                    <td colSpan={4} className="py-2 px-3 border-b border-gray-100 text-right font-semibold text-gray-900">
                      Total Amount:
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 text-right font-bold text-lg text-gray-900">
                      {formatCurrency(quotation.totalAmount || 0, quotation.currency || getCurrentSbuCurrency())}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Notes */}
        {quotation.notes && (
          <div className="border-t border-gray-100 pt-4">
            <h3 className="text-sm font-semibold text-gray-900 mb-1">Notes</h3>
            <p className="text-sm text-gray-700 whitespace-pre-line">{quotation.notes}</p>
          </div>
        )}
      </div>

      {/* Accept Modal */}
      <Modal
        isOpen={showAcceptModal}
        onClose={() => setShowAcceptModal(false)}
        title="Accept Quotation"
      >
        <p className="text-gray-700 mb-6">Are you sure you want to accept this quotation?</p>
        <ModalFooter>
          <button
            onClick={() => setShowAcceptModal(false)}
            className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleAccept}
            disabled={processing}
            className="px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary-dark transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {processing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle className="h-4 w-4" />
            )}
            Accept Quotation
          </button>
        </ModalFooter>
      </Modal>

      {/* Reject Modal */}
      <Modal
        isOpen={showRejectModal}
        onClose={() => {
          setShowRejectModal(false);
          setRejectReason('');
          setRejectComments('');
        }}
        title="Reject Quotation"
      >
        <div ref={rejectForm.formRef} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Rejection Reason *
            </label>
            <input
              type="text"
              value={rejectReason}
              onChange={(e: any) => setRejectReason(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              placeholder="Enter rejection reason"
              maxLength={TEXT_LIMITS.long}
              {...rejectForm.invalid('reason')}
            />
            <FieldError message={rejectForm.errors.reason} />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Comments</label>
            <textarea
              value={rejectComments}
              onChange={(e: any) => setRejectComments(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              placeholder="Additional comments (optional)"
              maxLength={TEXT_LIMITS.long}
              {...rejectForm.invalid('comments')}
            />
            <FieldError message={rejectForm.errors.comments} />
          </div>
        </div>
        <ModalFooter>
          <button
            onClick={() => {
              setShowRejectModal(false);
              setRejectReason('');
              setRejectComments('');
            }}
            className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleReject}
            disabled={processing}
            className="px-4 py-2 border border-red-200 text-red-700 rounded-xl text-sm font-medium hover:bg-red-50 transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {processing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <XCircle className="h-4 w-4" />
            )}
            Reject Quotation
          </button>
        </ModalFooter>
      </Modal>

      {/* Request Revision Modal */}
      <Modal
        isOpen={showReviseModal}
        onClose={() => {
          setShowReviseModal(false);
          setReviseReason('');
          setReviseTarget('');
        }}
        title="Request Price Revision"
      >
        <div ref={reviseForm.formRef} className="space-y-4">
          <p className="text-sm text-gray-600">
            The supplier will be notified to resubmit a revised quotation. Their current
            quotation is set aside until they respond; the new price supersedes it.
          </p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Reason for revision *
            </label>
            <input
              type="text"
              value={reviseReason}
              onChange={(e: any) => setReviseReason(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              placeholder="e.g. Price above budget — request improved pricing"
              maxLength={TEXT_LIMITS.long}
              {...reviseForm.invalid('reason')}
            />
            <FieldError message={reviseForm.errors.reason} />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Target / guidance (optional)
            </label>
            <textarea
              value={reviseTarget}
              onChange={(e: any) => setReviseTarget(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
              placeholder={`e.g. Target unit price ${quotation?.currency || getCurrentSbuCurrency()} 550, or a lower total`}
              maxLength={TEXT_LIMITS.long}
              {...reviseForm.invalid('targetNote')}
            />
            <FieldError message={reviseForm.errors.targetNote} />
          </div>
        </div>
        <ModalFooter>
          <button
            onClick={() => {
              setShowReviseModal(false);
              setReviseReason('');
              setReviseTarget('');
            }}
            className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleRequestRevision}
            disabled={processing}
            className="px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary-dark transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <DollarSign className="h-4 w-4" />}
            Request Revision
          </button>
        </ModalFooter>
      </Modal>

      <CreatePurchaseOrderDrawer
        isOpen={showCreatePOModal}
        quotationId={id}
        onClose={() => setShowCreatePOModal(false)}
        onSaved={handlePOCreated}
      />
    </div>
  );
}
