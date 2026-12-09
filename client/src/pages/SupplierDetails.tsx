import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { procurementAPI } from '../lib/api';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import Tabs from '../components/Tabs';
import KysDocuments from '../components/KysDocuments';
import SupplierContracts from '../components/contracts/SupplierContracts';
import { requiredDocumentTypesForTier } from '../components/supplier/kysRequirements';
import {
  KYS_CHECKLIST_ITEMS,
  TEXT_LIMITS,
  getRequiredChecklistKeys,
  isProcurementHead,
  validateActivationSubmission,
  validateKysOverride,
  validateSupplierDecision,
  validateTierAssignment,
  type SupplierReviewDecision
} from '@fossil/shared';
import FieldError from '../components/FieldError';
import { usePrompt } from '../components/PromptModal';
import { useFormValidation } from '../lib/useFormValidation';
import SupplierEditableSection from '../components/supplier/SupplierEditableSection';
import {
  draftPayloadForSection,
  supplierToDraft,
  type SupplierDraft
} from '../components/supplier/SupplierProfileEditor';
import {
  Ban,
  Check,
  CheckCircle,
  Clock,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import {
  businessTypeLabel,
  entityTypeLabel,
  isAwaitingActivation,
  supplierStatusLabel
} from '../lib/supplierTypes';

const statusColors: any = {
  pending: 'bg-amber-100 text-amber-700',
  active: 'bg-green-100 text-green-700',
  suspended: 'bg-gray-100 text-gray-700',
  blacklisted: 'bg-red-100 text-red-700',
  dormant: 'bg-gray-100 text-gray-700',
  rejected: 'bg-red-100 text-red-700'
};

const statusIcons: any = {
  pending: Clock,
  active: CheckCircle,
  suspended: XCircle,
  blacklisted: XCircle,
  dormant: Clock,
  rejected: XCircle
};

// Onboarding decisions that need a written reason.
const REASONED_ACTIONS = ['blacklist', 'reinstate', 'returnActivation', 'rejectRegistration', 'reopenRegistration'];

const KYS_LABELS: Record<string, string> = Object.fromEntries(
  KYS_CHECKLIST_ITEMS.map((item) => [item.key, item.label])
);

function VettingForm({ supplier, onSaved, showToast }: { supplier: any; onSaved: (s: any) => void; showToast: (m: string, t: string) => void }) {
  const [form, setForm] = React.useState({
    vettingStatus: supplier.vettingStatus || 'not_started',
    siteVisitDate: supplier.siteVisitDate ? new Date(supplier.siteVisitDate).toISOString().split('T')[0] : '',
    siteVisitBy: supplier.siteVisitBy || '',
    siteVisitNotes: supplier.siteVisitNotes || '',
    onboardingMethod: supplier.onboardingMethod || '',
    onboardingMethodNotes: supplier.onboardingMethodNotes || ''
  });
  const [saving, setSaving] = React.useState(false);

  const save = async () => {
    setSaving(true);
    try {
      // `/suppliers/:id` does not exist; the record is updated under /procurement.
      const { data } = await procurementAPI.updateSupplier(supplier._id, {
        vettingStatus: form.vettingStatus || undefined,
        siteVisitDate: form.siteVisitDate || undefined,
        siteVisitBy: form.siteVisitBy.trim() || undefined,
        siteVisitNotes: form.siteVisitNotes.trim() || undefined,
        onboardingMethod: form.onboardingMethod || undefined,
        onboardingMethodNotes: form.onboardingMethodNotes.trim() || undefined
      });
      onSaved(data.data);
      showToast('Vetting record saved', 'success');
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to save vetting record', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border-t border-gray-100 pt-4 space-y-3">
      <p className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Update vetting record</p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Status</label>
          <select value={form.vettingStatus} onChange={e => setForm(f => ({ ...f, vettingStatus: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm">
            <option value="not_started">Not started</option>
            <option value="in_progress">In progress</option>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Visit date</label>
          <input type="date" value={form.siteVisitDate} onChange={e => setForm(f => ({ ...f, siteVisitDate: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Conducted by</label>
          <input type="text" value={form.siteVisitBy} onChange={e => setForm(f => ({ ...f, siteVisitBy: e.target.value }))}
            placeholder="Officer name" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Onboarding method</label>
          <select value={form.onboardingMethod} onChange={e => setForm(f => ({ ...f, onboardingMethod: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm">
            <option value="">— select —</option>
            <option value="newspaper">Newspaper invitation</option>
            <option value="direct_application">Direct application</option>
            <option value="referral">Referral</option>
            <option value="existing">Existing supplier</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>
      <div>
        <label className="block text-xs text-gray-500 mb-1">Site visit notes</label>
        <textarea value={form.siteVisitNotes} onChange={e => setForm(f => ({ ...f, siteVisitNotes: e.target.value }))}
          rows={2} placeholder="Observations from the site visit…"
          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm resize-none" />
      </div>
      <button onClick={save} disabled={saving}
        className="px-4 py-2 bg-primary text-white text-sm font-medium rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50">
        {saving ? 'Saving…' : 'Save vetting record'}
      </button>
    </div>
  );
}

const EDITABLE_SUPPLIER_TABS = [
  'overview',
  'corporate',
  'banking',
  'trade',
  'directors',
  'references'
] as const;

export default function SupplierDetails() {
  const { id } = useParams();
  const location = useLocation();
  const { showToast } = useToast();
  const { user } = useAuth();
  // The COO and admins see the full record but maintain nothing on it: editing,
  // KYS, tiering and status changes are procurement's.
  const canManage = user?.role === 'procurement_officer' || isProcurementHead(user);
  // Approving an activation, returning it, and rejecting or reopening a
  // registration are the Head of Procurement's and the COO's.
  const canDecide = user?.role === 'coo' || isProcurementHead(user);
  const userId = String(user?._id || user?.id || '');

  const [supplier, setSupplier] = useState<any>(null);
  const [evaluations, setEvaluations] = useState<any[]>([]);
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [kysSaving, setKysSaving] = useState(false);
  const [tab, setTab] = useState('overview');
  const [docStep, setDocStep] = useState(0);
  const [pendingAction, setPendingAction] = useState<any>(null);
  const [actionReason, setActionReason] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [showOverrideConfirm, setShowOverrideConfirm] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitNotes, setSubmitNotes] = useState('');
  const [submitOverrideReason, setSubmitOverrideReason] = useState('');
  const [profileDraft, setProfileDraft] = useState<SupplierDraft | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileEditing, setProfileEditing] = useState(false);

  const supplierId = id as string;

  const load = async () => {
    if (!supplierId) return;
    try {
      setLoading(true);
      const [detailResponse, evaluationsResponse] = await Promise.all([
        procurementAPI.getSupplier(supplierId),
        procurementAPI.getSupplierEvaluations(supplierId)
      ]);
      setSupplier(detailResponse.data.data);
      setEvaluations(evaluationsResponse.data.data || []);
      setChecklist(detailResponse.data.data?.kysChecklist || {});
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load supplier details', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId]);

  useEffect(() => {
    const tabFromQuery = new URLSearchParams(location.search).get('tab');
    if (tabFromQuery) {
      setTab(tabFromQuery);
    }
  }, [location.search]);

  useEffect(() => {
    setProfileEditing(false);
    if (supplier && EDITABLE_SUPPLIER_TABS.includes(tab as typeof EDITABLE_SUPPLIER_TABS[number])) {
      setProfileDraft(supplierToDraft(supplier));
    }
  }, [supplier, tab]);

  const handleTabChange = (nextTab: string) => {
    setProfileEditing(false);
    setTab(nextTab);
    if (nextTab === 'documents') setDocStep(0);
  };

  const startProfileEdit = () => {
    if (supplier) {
      setProfileDraft(supplierToDraft(supplier));
    }
    setProfileEditing(true);
  };

  const cancelProfileEdit = () => {
    if (supplier) {
      setProfileDraft(supplierToDraft(supplier));
    }
    setProfileEditing(false);
  };

  const refreshSupplier = (updated: any) => {
    setSupplier(updated);
    setChecklist(updated?.kysChecklist || {});
    if (EDITABLE_SUPPLIER_TABS.includes(tab as typeof EDITABLE_SUPPLIER_TABS[number])) {
      setProfileDraft(supplierToDraft(updated));
    }
  };

  /** Resolves with the error when the save fails, so the section can show it under the field. */
  const saveProfileSection = async (): Promise<unknown> => {
    if (!supplier || !profileDraft || !EDITABLE_SUPPLIER_TABS.includes(tab as typeof EDITABLE_SUPPLIER_TABS[number])) return undefined;
    try {
      setProfileSaving(true);
      const payload = draftPayloadForSection(tab, profileDraft);
      const res = await procurementAPI.updateSupplier(supplier._id, payload);
      const updated = res.data?.data;
      if (updated) {
        refreshSupplier(updated);
      }
      setProfileEditing(false);
      // A banking edit becomes a held change request; say so rather than "saved".
      showToast(res.data?.message || 'Supplier profile saved', 'success');
      return undefined;
    } catch (error: any) {
      return error;
    } finally {
      setProfileSaving(false);
    }
  };

  // Count against the canonical required set for this supplier's tier, not the
  // keys that happen to be stored: a profile with 2 stored booleans both true
  // previously displayed "2/2" and enabled a button the server then rejected.
  const completion = useMemo(() => {
    const requiredKeys = getRequiredChecklistKeys(supplier?.tier);
    const ticked = requiredKeys.filter((key: string) => checklist[key]).length;
    return {
      keys: requiredKeys,
      ticked,
      isComplete: ticked === requiredKeys.length,
      missing: requiredKeys.filter((key: string) => !checklist[key])
    };
  }, [checklist, supplier?.tier]);

  // The confirm dialog for status changes and onboarding decisions.
  const decisionForm = useFormValidation(
    (values: { reason: string }) =>
      pendingAction ? validateSupplierDecision(pendingAction as SupplierReviewDecision, values) : {},
    { reason: actionReason }
  );
  // Submit for activation: KYS short of the tier needs an override reason.
  const submitForm = useFormValidation(
    (values: { notes: string; kysOverrideReason: string }) =>
      validateActivationSubmission(values, { overrideRequired: !completion.isComplete }),
    { notes: submitNotes, kysOverrideReason: completion.isComplete ? '' : submitOverrideReason }
  );
  // Activate without KYS (a suspended or dormant supplier).
  const overrideForm = useFormValidation(
    (values: { reason: string }) => validateKysOverride({ overrideKys: true, reason: values.reason }),
    { reason: overrideReason }
  );
  const { ask, promptElement } = usePrompt();

  const checklistSections = useMemo(() => {
    type KysItem = (typeof KYS_CHECKLIST_ITEMS)[number];
    const grouped = KYS_CHECKLIST_ITEMS.reduce<Record<string, KysItem[]>>((acc, item) => {
      acc[item.section] = acc[item.section] || [];
      acc[item.section].push(item);
      return acc;
    }, {});

    return Object.entries(grouped).map(([section, items]) => ({ section, items }));
  }, []);

  const toggleCheck = async (key: string) => {
    if (!supplier) return;
    const value = !checklist[key];
    const prev = checklist;
    const next = { ...checklist, [key]: value };
    setChecklist(next);
    try {
      setKysSaving(true);
      const res = await procurementAPI.updateKys(supplier._id, { checklist: { [key]: value } });
      const updated = res.data?.data?.supplier;
      if (updated) {
        setSupplier(updated);
        setChecklist(updated.kysChecklist || next);
      }
    } catch (error: any) {
      setChecklist(prev);
      showToast(error.response?.data?.message || 'Could not save change', 'error');
    } finally {
      setKysSaving(false);
    }
  };

  const uploadDoc = async (payload: any) => {
    if (!supplier) return;
    await procurementAPI.uploadSupplierDocument(supplier._id, payload);
    await load();
  };

  const [tierSaving, setTierSaving] = useState(false);
  const [tierSuggestion, setTierSuggestion] = useState<any>(null);

  useEffect(() => {
    if (!supplier?._id) return;
    procurementAPI
      .getSupplierTierSuggestion(supplier._id)
      .then((res: any) => setTierSuggestion(res.data?.data))
      // Advisory only — a failure here must not block the page.
      .catch(() => setTierSuggestion(null));
  }, [supplier?._id]);

  const assignTier = async (tier: string) => {
    if (!supplier) return;
    const tierReason = (value: string) => validateTierAssignment({ tier, reason: value }).reason || '';
    const answer = await ask({
      title: `Classify as ${tier}`,
      subtitle: supplier.companyName,
      message: `Why is ${supplier.companyName} classified as ${tier}?`,
      fields: [
        {
          name: 'reason',
          label: 'Reason',
          multiline: true,
          maxLength: TEXT_LIMITS.long,
          requiredMessage: tierReason(''),
          validate: tierReason
        }
      ],
      confirmLabel: 'Set tier'
    });
    if (!answer) return;
    try {
      setTierSaving(true);
      await procurementAPI.setSupplierTier(supplier._id, { tier, reason: answer.reason });
      showToast(`Classified as ${tier}`, 'success');
      await load();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Could not set the tier', 'error');
    } finally {
      setTierSaving(false);
    }
  };

  const verifyDoc = async (doc: any, verified: boolean, notes?: string) => {
    if (!supplier) return;
    await procurementAPI.verifySupplierDocument(supplier._id, doc._id, { verified, notes });
    await load();
  };

  const deleteDoc = async (doc: any) => {
    if (!supplier) return;
    await procurementAPI.deleteSupplierDocument(supplier._id, doc._id);
    await load();
  };

  // Reactivation of a suspended or dormant supplier. A pending one is put
  // forward with Submit for activation instead (see submitForActivation).
  const verifyKys = async (overrideKys = false) => {
    if (!supplier) return;
    if (!canRunKysActivation) {
      showToast(isBlacklisted ? 'Lift the blacklisting first.' : 'This supplier is already active.', 'error');
      return;
    }
    if (overrideKys && !overrideForm.check()) return;
    try {
      setKysSaving(true);
      const res = await procurementAPI.verifyKys(supplier._id, {
        approveForActivation: true,
        overrideKys,
        reason: overrideKys ? overrideReason.trim() : undefined
      });
      showToast(
        res.data?.message ||
          (overrideKys ? 'Supplier activated without KYS (override applied)' : 'KYS verified and supplier activated'),
        'success'
      );
      await load();
    } catch (error: any) {
      if (!(overrideKys && overrideForm.fromServer(error))) {
        showToast(error.response?.data?.message || 'Verification failed', 'error');
      }
    } finally {
      setKysSaving(false);
    }
  };

  const runSetStatus = async (status: string) => {
    if (!supplier) return;
    try {
      setSaving(true);
      const res = await procurementAPI.setSupplierStatus(supplier._id, {
        status,
        reason: actionReason.trim() || undefined
      });
      showToast(res.data.message || 'Supplier status updated', 'success');
      refreshSupplier(res.data.data);
      setPendingAction(null);
      setActionReason('');
    } catch (error: any) {
      if (!decisionForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to update supplier', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const runBlacklist = async () => {
    if (!supplier) return;
    try {
      setSaving(true);
      const res = await procurementAPI.blacklistSupplier(supplier._id, {
        reason: actionReason.trim()
      });
      showToast('Supplier blacklisted', 'success');
      refreshSupplier(res.data.data);
      setPendingAction(null);
      setActionReason('');
    } catch (error: any) {
      if (!decisionForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to blacklist supplier', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  // Returns the supplier to pending; re-approval then goes through KYS.
  const runReinstate = async () => {
    if (!supplier) return;
    try {
      setSaving(true);
      const res = await procurementAPI.reinstateSupplier(supplier._id, { reason: actionReason.trim() });
      showToast(res.data.message || 'Blacklisting lifted', 'success');
      refreshSupplier(res.data.data);
      setPendingAction(null);
      setActionReason('');
    } catch (error: any) {
      if (!decisionForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to lift the blacklisting', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const openSubmitModal = () => {
    submitForm.reset();
    setShowSubmitModal(true);
  };

  // Maker: put a pending supplier forward. KYS short of its tier needs an
  // override reason, which the approver sees.
  const submitForActivation = async () => {
    if (!supplier) return;
    if (!submitForm.check()) return;
    try {
      setKysSaving(true);
      const res = await procurementAPI.submitSupplierActivation(supplier._id, {
        notes: submitNotes.trim() || undefined,
        kysOverrideReason: completion.isComplete ? undefined : submitOverrideReason.trim()
      });
      showToast(res.data?.message || 'Submitted for activation', 'success');
      setShowSubmitModal(false);
      setSubmitNotes('');
      setSubmitOverrideReason('');
      await load();
    } catch (error: any) {
      if (!submitForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Could not submit for activation', 'error');
      }
    } finally {
      setKysSaving(false);
    }
  };

  // Checker decisions and the registration outcome. Each reloads the record,
  // which carries the names the banners show.
  const runOnboardingDecision = async (call: () => Promise<any>, fallback: string) => {
    try {
      setSaving(true);
      const res = await call();
      showToast(res.data?.message || 'Done', 'success');
      setPendingAction(null);
      setActionReason('');
      await load();
    } catch (error: any) {
      if (!decisionForm.fromServer(error)) {
        showToast(error.response?.data?.message || fallback, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const openPendingAction = (action: SupplierReviewDecision) => {
    setActionReason('');
    decisionForm.reset();
    setPendingAction(action);
  };

  const confirmPendingAction = () => {
    if (!decisionForm.check()) return;
    if (pendingAction === 'suspend') return runSetStatus('suspended');
    if (pendingAction === 'reactivate') return runSetStatus('active');
    if (pendingAction === 'dormant') return runSetStatus('dormant');
    if (pendingAction === 'blacklist') return runBlacklist();
    if (pendingAction === 'reinstate') return runReinstate();
    if (!supplier) return;
    const reason = { reason: actionReason.trim() };
    if (pendingAction === 'approveActivation') {
      return runOnboardingDecision(() => procurementAPI.approveSupplierActivation(supplier._id), 'Could not approve the activation');
    }
    if (pendingAction === 'returnActivation') {
      return runOnboardingDecision(() => procurementAPI.returnSupplierActivation(supplier._id, reason), 'Could not return the request');
    }
    if (pendingAction === 'rejectRegistration') {
      return runOnboardingDecision(() => procurementAPI.rejectSupplierRegistration(supplier._id, reason), 'Could not reject the registration');
    }
    if (pendingAction === 'reopenRegistration') {
      return runOnboardingDecision(() => procurementAPI.reopenSupplierRegistration(supplier._id, reason), 'Could not reopen the registration');
    }
  };

  const closePendingAction = () => {
    setPendingAction(null);
    setActionReason('');
  };

  const checklistDocuments = Array.isArray(supplier?.complianceDocuments) ? supplier.complianceDocuments : [];
  const latestEvaluation = evaluations?.[0];
  const performanceScore = latestEvaluation?.overallScore != null && latestEvaluation.overallScore > 0
    ? `${latestEvaluation.overallScore}/5`
    : '—';
  const kysLabel = supplier?.kysExempt
    ? 'Exempt'
    : supplier?.kysComplete
      ? 'Verified'
      : 'Pending';
  // A blacklisted supplier must have the blacklisting lifted first; the API
  // refuses KYS verification for them, so the button is not offered.
  const isBlacklisted = supplier?.status === 'blacklisted';
  const isRejected = supplier?.status === 'rejected';
  const isPending = supplier?.status === 'pending';
  const canRunKysActivation = supplier?.status !== 'active' && !isBlacklisted && !isRejected;
  // Activation is two people's: whoever submitted it cannot also approve it.
  const awaiting = isAwaitingActivation(supplier);
  const activationRequest = supplier?.activationRequest;
  const requester = activationRequest?.requestedBy;
  const requesterName =
    requester && typeof requester === 'object'
      ? [requester.firstName, requester.lastName].filter(Boolean).join(' ') || 'a colleague'
      : 'a colleague';
  const isRequester = !!requester && String(requester?._id || requester) === userId;
  const canDecideThis = canDecide && !isRequester;
  const rejectedByName =
    supplier?.rejectedBy && typeof supplier.rejectedBy === 'object'
      ? [supplier.rejectedBy.firstName, supplier.rejectedBy.lastName].filter(Boolean).join(' ')
      : '';
  const directorCount = Array.isArray(supplier?.contactPersons) ? supplier.contactPersons.length : 0;
  const referenceCount = Array.isArray(supplier?.clientReferrals) ? supplier.clientReferrals.length : 0;
  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'corporate', label: 'Corporate' },
    { value: 'banking', label: 'Banking' },
    { value: 'trade', label: 'Trade' },
    { value: 'directors', label: 'Directors', count: directorCount },
    { value: 'references', label: 'References', count: referenceCount },
    { value: 'documents', label: 'Documents', count: checklistDocuments.length },
    { value: 'contracts', label: 'Contracts' },
    { value: 'vetting', label: 'Vetting' },
    { value: 'performance', label: 'Performance', count: evaluations.length }
  ];

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[50vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!supplier) {
    return (
      <div className="p-8">
        <PageHeader
          backTo="/app/suppliers"
          backLabel="Back to suppliers"
          title="Supplier not found"
          subtitle="The supplier record could not be loaded."
        />
      </div>
    );
  }

  const StatusIcon = statusIcons[supplier.status] || Clock;
  const formatDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-ZA') : '—');

  // The few facts worth seeing before opening a tab; the rest live in the tabs.
  const facts: Array<{ label: string; value: React.ReactNode; sub?: string }> = [
    { label: 'KYS', value: kysLabel, sub: `${completion.ticked}/${completion.keys.length} required checks` },
    { label: 'Diligence tier', value: <span className="capitalize">{supplier.tier || 'Unclassified'}</span> },
    // Separate from status: only a spend-authorised supplier can be awarded or sent a PO.
    {
      label: 'Spend authorisation',
      value: supplier.transactability === 'spend_authorized'
        ? 'Authorised'
        : supplier.transactability === 'prospective' ? 'Prospective' : 'Not authorised',
      sub: supplier.transactability === 'spend_authorized'
        ? 'Can be awarded and paid'
        : supplier.transactability === 'prospective' ? 'May quote, not be awarded' : 'Cannot be awarded'
    },
    {
      label: 'Business',
      value: businessTypeLabel(supplier.businessType) || 'Not specified',
      sub: entityTypeLabel(supplier.entityType) || undefined
    },
    {
      label: 'Performance',
      value: performanceScore,
      sub: latestEvaluation ? `Evaluated ${formatDate(latestEvaluation.createdAt)}` : 'Not evaluated yet'
    },
    ...(latestEvaluation?.nextReviewDue ? [{ label: 'Next review', value: formatDate(latestEvaluation.nextReviewDue) }] : [])
  ];

  const actionButton = 'inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border rounded-lg transition-colors';
  const panel = 'rounded-xl border border-gray-200 p-4';

  return (
    <div className="p-8">
      <PageHeader
        backTo="/app/suppliers"
        backLabel="Back to suppliers"
        title={supplier.companyName}
        subtitle={[
          supplier.supplierCode,
          (supplier.tradingName || supplier.tradingAs) ? `Trading as ${supplier.tradingName || supplier.tradingAs}` : ''
        ].filter(Boolean).join(' · ') || undefined}
        bottomSpacing="mb-4"
        actions={
          <>
            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium ${statusColors[supplier.status]}`}>
              <StatusIcon className="h-4 w-4" />
              {supplierStatusLabel(supplier)}
            </span>
            {/* While a request waits, these decisions sit on its banner instead. */}
            {canDecide && isPending && !awaiting && (
              <button type="button" onClick={() => openPendingAction('rejectRegistration')} className={`${actionButton} text-red-700 border-red-200 hover:bg-red-50`}>
                <XCircle className="h-4 w-4" />
                Reject registration
              </button>
            )}
            {canManage && (supplier.status === 'suspended' || supplier.status === 'dormant') && (
              <button type="button" onClick={() => openPendingAction('reactivate')} className={`${actionButton} bg-primary border-primary text-white hover:bg-primary-dark`}>
                <CheckCircle className="h-4 w-4" />
                Reactivate
              </button>
            )}
            {canManage && supplier.status === 'active' && (
              <>
                <button type="button" onClick={() => openPendingAction('suspend')} className={`${actionButton} text-gray-700 border-gray-300 hover:bg-gray-50`}>
                  <Ban className="h-4 w-4" />
                  Suspend
                </button>
                <button type="button" onClick={() => openPendingAction('dormant')} className={`${actionButton} text-gray-700 border-gray-300 hover:bg-gray-50`}>
                  <Clock className="h-4 w-4" />
                  Mark dormant
                </button>
              </>
            )}
            {canManage && supplier.status !== 'blacklisted' && (
              <button type="button" onClick={() => openPendingAction('blacklist')} className={`${actionButton} text-red-700 border-red-200 hover:bg-red-50`}>
                <XCircle className="h-4 w-4" />
                Blacklist
              </button>
            )}
            {canManage && isBlacklisted && (
              <button type="button" onClick={() => openPendingAction('reinstate')} className={`${actionButton} text-gray-700 border-gray-300 hover:bg-gray-50`}>
                <CheckCircle className="h-4 w-4" />
                Lift blacklisting
              </button>
            )}
          </>
        }
      />

      {supplier.status === 'blacklisted' && supplier.blacklistReason && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span className="font-medium">Blacklist reason: </span>{supplier.blacklistReason}
        </div>
      )}
      {awaiting && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <p className="font-medium">
                Awaiting activation approval — submitted by {requesterName} on {formatDate(activationRequest?.requestedAt)}
              </p>
              {activationRequest?.kysOverride && (
                <p><span className="font-medium">KYS override requested: </span>{activationRequest.kysOverrideReason}</p>
              )}
              {activationRequest?.notes && (
                <p><span className="font-medium">Notes: </span>{activationRequest.notes}</p>
              )}
              {!canDecideThis && (
                <p className="text-amber-800">
                  {isRequester
                    ? 'You submitted this, so the Head of Procurement or the COO — someone other than you — must approve it.'
                    : 'Needs approval by the Head of Procurement or the COO.'}
                </p>
              )}
            </div>
            {canDecideThis && (
              <div className="flex flex-wrap gap-2 shrink-0">
                <button type="button" onClick={() => openPendingAction('approveActivation')} className={`${actionButton} bg-primary border-primary text-white hover:bg-primary-dark`}>
                  <CheckCircle className="h-4 w-4" />
                  Approve activation
                </button>
                <button type="button" onClick={() => openPendingAction('returnActivation')} className={`${actionButton} bg-white text-gray-700 border-gray-300 hover:bg-gray-50`}>
                  <RotateCcw className="h-4 w-4" />
                  Return
                </button>
                <button type="button" onClick={() => openPendingAction('rejectRegistration')} className={`${actionButton} bg-white text-red-700 border-red-200 hover:bg-red-50`}>
                  <XCircle className="h-4 w-4" />
                  Reject registration
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {isRejected && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="font-medium">
                Registration rejected{rejectedByName ? ` by ${rejectedByName}` : ''}{supplier.rejectedAt ? ` on ${formatDate(supplier.rejectedAt)}` : ''}
              </p>
              {supplier.rejectionReason && <p><span className="font-medium">Reason: </span>{supplier.rejectionReason}</p>}
            </div>
            {canDecide && (
              <button type="button" onClick={() => openPendingAction('reopenRegistration')} className={`${actionButton} shrink-0 bg-white text-gray-700 border-gray-300 hover:bg-gray-50`}>
                <RotateCcw className="h-4 w-4" />
                Reopen registration
              </button>
            )}
          </div>
        </div>
      )}
      {supplier.kysExempt && supplier.kysExemptReason && (
        <div className="mb-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span className="font-medium">KYS override: </span>{supplier.kysExemptReason}
        </div>
      )}

      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 mb-5">
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-3 px-5 py-4">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-[11px] uppercase tracking-wide text-gray-400">{fact.label}</dt>
              <dd className="mt-0.5 text-sm font-medium text-gray-900 truncate">{fact.value}</dd>
              {fact.sub && <dd className="text-xs text-gray-500 truncate">{fact.sub}</dd>}
            </div>
          ))}
        </dl>
      </section>

      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-5">
        <Tabs tabs={tabs} activeTab={tab} onTabChange={handleTabChange} variant="pills" />

        {(EDITABLE_SUPPLIER_TABS as readonly string[]).includes(tab) && supplier && profileDraft && (
          <SupplierEditableSection
            section={tab}
            supplier={supplier}
            draft={profileDraft}
            editing={profileEditing}
            saving={profileSaving}
            onEdit={canManage ? startProfileEdit : undefined}
            onCancel={cancelProfileEdit}
            onSave={saveProfileSection}
            onDraftChange={setProfileDraft}
          />
        )}

        {tab === 'documents' && (() => {
          const DOC_STEPS = [
            { label: 'Documents', done: checklistDocuments.length > 0 },
            { label: 'Checklist', done: completion.isComplete },
            { label: isPending || isRejected ? 'Activate' : 'Verify', done: supplier.status === 'active' }
          ];
          return (
            <div className="space-y-6">
              {/* Horizontal step nav */}
              <nav className="flex items-center">
                {DOC_STEPS.map((step, i) => {
                  const active = i === docStep;
                  const past = i < docStep;
                  return (
                    <React.Fragment key={step.label}>
                      <button
                        type="button"
                        onClick={() => setDocStep(i)}
                        className="flex items-center gap-2 shrink-0"
                      >
                        <div className={`w-7 h-7 rounded-full flex items-center justify-center ring-2 transition-colors ${
                          step.done
                            ? 'bg-primary ring-primary'
                            : active
                              ? 'bg-white ring-primary'
                              : 'bg-white ring-gray-200'
                        }`}>
                          {step.done
                            ? <Check className="h-3.5 w-3.5 text-white" />
                            : <span className={`text-[11px] font-bold ${active ? 'text-primary' : 'text-gray-400'}`}>{i + 1}</span>
                          }
                        </div>
                        <span className={`text-sm font-medium ${active ? 'text-primary' : step.done || past ? 'text-gray-500' : 'text-gray-400'}`}>
                          {step.label}
                        </span>
                      </button>
                      {i < DOC_STEPS.length - 1 && (
                        <div className={`flex-1 h-px mx-3 ${past || step.done ? 'bg-primary/40' : 'bg-gray-200'}`} />
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>

              {/* Step 1 — compliance document uploads */}
              {docStep === 0 && (
                <KysDocuments
                  documents={checklistDocuments}
                  fetchFile={async (doc) => (await procurementAPI.getSupplierDocumentFile(supplier._id, doc._id)).data}
                  requiredTypes={requiredDocumentTypesForTier(supplier.tier)}
                  readOnly={!canManage}
                  onUpload={uploadDoc}
                  onDelete={deleteDoc}
                  onVerify={verifyDoc}
                  title="Required and optional documents"
                />
              )}

              {/* Step 2 — KYS checklist */}
              {docStep === 1 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-sm font-semibold text-gray-900">KYS checklist</p>
                    <div className="flex items-center gap-3">
                      <div className="w-32 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-primary rounded-full transition-all"
                          style={{ width: `${completion.keys.length ? (completion.ticked / completion.keys.length) * 100 : 0}%` }} />
                      </div>
                      <span className="text-xs text-gray-500 tabular-nums">{completion.ticked}/{completion.keys.length}</span>
                    </div>
                  </div>
                  {checklistSections.map(({ section, items }) => (
                    <div key={section} className="rounded-xl border border-gray-200 overflow-hidden">
                      <div className="bg-gray-50 px-4 py-2 flex items-center justify-between">
                        <p className="text-sm font-semibold text-gray-900">{section}</p>
                        <p className="text-xs text-gray-500">{items.filter((item) => checklist[item.key]).length}/{items.length}</p>
                      </div>
                      <div className="divide-y divide-gray-100">
                        {items.map((item) => (
                          <label key={item.key} className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-gray-50">
                            <input type="checkbox" checked={!!checklist[item.key]} onChange={() => toggleCheck(item.key)} disabled={kysSaving || !canManage} />
                            <p className="flex-1 text-sm text-gray-900">{item.label}</p>
                            <span className="text-xs text-gray-400">{item.required ? 'Required' : 'Optional'}</span>
                            {checklist[item.key] && <CheckCircle className="h-4 w-4 text-green-600 shrink-0" />}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Step 3 — assign tier + verify */}
              {docStep === 2 && (
                <div className="max-w-sm space-y-6">
                  {/* Tier */}
                  <div className={`${panel} space-y-3`}>
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-gray-900">Diligence tier</p>
                      {supplier.tier && <span className="text-xs font-medium text-primary capitalize">{supplier.tier}</span>}
                    </div>
                    <p className="text-xs text-gray-400">Sets how many KYS items are required. Unclassified is treated as full depth.</p>
                    {canManage && (
                      <div className="flex flex-wrap gap-2">
                        {['critical', 'strategic', 'tactical', 'transactional'].map((t) => (
                          <button key={t} type="button" disabled={tierSaving || supplier.tier === t} onClick={() => assignTier(t)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border capitalize transition-colors ${
                              supplier.tier === t ? 'bg-primary text-white border-primary' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                            } disabled:opacity-50`}>
                            {t}
                          </button>
                        ))}
                      </div>
                    )}
                    {tierSuggestion && supplier.tier !== tierSuggestion.suggested && (
                      <p className="text-xs text-amber-700">
                        Suggested: <span className="font-medium capitalize">{tierSuggestion.suggested}</span> — {tierSuggestion.rationale}
                      </p>
                    )}
                  </div>

                  {/* Activate */}
                  <div className={`${panel} space-y-3`}>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-primary" />
                      <p className="text-sm font-semibold text-gray-900">
                        {isPending || isRejected ? 'Activation' : 'Verify KYS & activate'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-primary rounded-full"
                          style={{ width: `${completion.keys.length ? (completion.ticked / completion.keys.length) * 100 : 0}%` }} />
                      </div>
                      <span className="text-xs text-gray-500 tabular-nums shrink-0">{completion.ticked}/{completion.keys.length} required</span>
                    </div>
                    {isBlacklisted ? (
                      <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
                        Supplier is blacklisted — lift the blacklisting before verifying KYS.
                      </p>
                    ) : isRejected ? (
                      <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
                        Registration rejected — it must be reopened before the supplier can be put forward for activation.
                      </p>
                    ) : !canRunKysActivation ? (
                      <p className="rounded-lg border border-green-100 bg-green-50 px-3 py-2 text-sm text-green-700">
                        Supplier is active — KYS verification is locked.
                      </p>
                    ) : awaiting ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                        Submitted for activation by {requesterName} on {formatDate(activationRequest?.requestedAt)} — awaiting approval by the Head of Procurement or the COO.
                      </p>
                    ) : !canManage ? (
                      <p className="text-sm text-gray-400">Managed by procurement</p>
                    ) : isPending ? (
                      // Onboarding takes two people: this puts the supplier
                      // forward, and someone else approves it.
                      <div className="space-y-2">
                        <button type="button" onClick={openSubmitModal} disabled={kysSaving}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50">
                          <Send className="h-4 w-4" />
                          Submit for activation
                        </button>
                        <p className="text-xs text-gray-500">
                          The Head of Procurement or the COO then approves it.
                          {!completion.isComplete && ' KYS is incomplete, so an override reason will be needed.'}
                        </p>
                      </div>
                    ) : showOverrideConfirm ? (
                      <div ref={overrideForm.formRef} className="space-y-3">
                        <div>
                          <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)}
                            rows={3} placeholder="Reason for KYS override (required)" maxLength={TEXT_LIMITS.long}
                            className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 resize-none"
                            {...overrideForm.invalid('reason')} />
                          <FieldError message={overrideForm.errors.reason} />
                        </div>
                        <div className="flex gap-2">
                          <button type="button" disabled={kysSaving}
                            onClick={() => { setShowOverrideConfirm(false); setOverrideReason(''); }}
                            className="flex-1 px-3 py-2 text-sm font-medium border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50">
                            Cancel
                          </button>
                          <button type="button" disabled={kysSaving} onClick={() => verifyKys(true)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark disabled:opacity-50">
                            {kysSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                            Confirm
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <button type="button" onClick={() => verifyKys(false)}
                          disabled={kysSaving || (!supplier.kysComplete && completion.ticked !== completion.keys.length)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50">
                          {kysSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                          Verify KYS &amp; activate
                        </button>
                        <button type="button" onClick={() => { overrideForm.reset(); setShowOverrideConfirm(true); }} disabled={kysSaving}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50">
                          Activate without KYS
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Prev / Next */}
              <div className="flex justify-between pt-2 border-t border-gray-100">
                {docStep > 0 ? (
                  <button type="button" onClick={() => setDocStep((s) => s - 1)}
                    className="px-4 py-2 text-sm font-medium border border-gray-200 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors">
                    Back
                  </button>
                ) : <div />}
                {docStep < 2 && (
                  <button type="button" onClick={() => setDocStep((s) => s + 1)}
                    className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors">
                    Next
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {tab === 'vetting' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className={`${panel} space-y-3`}>
              <h3 className="text-sm font-semibold text-gray-900">Onboarding method (§ 6.2.1)</h3>
              <div>
                <p className="text-xs text-gray-500 mb-0.5">How the supplier joined the register</p>
                <p className="text-sm font-medium text-gray-900 capitalize">
                  {supplier.onboardingMethod?.replace(/_/g, ' ') || '—'}
                </p>
              </div>
              {supplier.onboardingMethodNotes && (
                <div>
                  <p className="text-xs text-gray-500 mb-0.5">Notes</p>
                  <p className="text-sm text-gray-800">{supplier.onboardingMethodNotes}</p>
                </div>
              )}
            </div>

            <div className={`${panel} space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-900">Site visit (§ 5.5)</h3>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${
                  supplier.vettingStatus === 'passed' ? 'bg-green-100 text-green-700' :
                  supplier.vettingStatus === 'failed' ? 'bg-red-100 text-red-700' :
                  supplier.vettingStatus === 'in_progress' ? 'bg-amber-100 text-amber-700' :
                  'bg-gray-100 text-gray-600'
                }`}>
                  {supplier.vettingStatus?.replace(/_/g, ' ') || 'Not started'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-gray-500 mb-0.5">Visit date</p>
                  <p className="font-medium text-gray-900">{formatDate(supplier.siteVisitDate)}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 mb-0.5">Conducted by</p>
                  <p className="font-medium text-gray-900">{supplier.siteVisitBy || '—'}</p>
                </div>
              </div>
              {supplier.siteVisitNotes && (
                <div>
                  <p className="text-xs text-gray-500 mb-0.5">Notes</p>
                  <p className="text-sm text-gray-800">{supplier.siteVisitNotes}</p>
                </div>
              )}
              {canManage && (
                <VettingForm supplier={supplier} onSaved={refreshSupplier} showToast={showToast} />
              )}
            </div>
          </div>
        )}

        {tab === 'performance' && (
          latestEvaluation ? (
            <div className={`${panel} space-y-3 text-sm`}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-medium text-gray-900">Latest evaluation · {latestEvaluation.overallScore}/5</p>
                  <p className="text-xs text-gray-500 capitalize">
                    {String(latestEvaluation.evaluationType || 'initial').replace(/_/g, ' ')} · {formatDate(latestEvaluation.createdAt)}
                    {latestEvaluation.nextReviewDue ? ` · next review ${formatDate(latestEvaluation.nextReviewDue)}` : ''}
                  </p>
                </div>
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-medium capitalize ${
                    latestEvaluation.recommendation === 'approve'
                      ? 'bg-emerald-100 text-emerald-700'
                      : latestEvaluation.recommendation === 'reject'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {String(latestEvaluation.recommendation || '').replace(/_/g, ' ')}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {Object.entries(latestEvaluation.scores || {})
                  .filter(([key]) => key !== 'otherNotes')
                  .map(([key, value]) => (
                    <div key={key} className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                      <p className="text-gray-500 capitalize">{key.replace(/([A-Z])/g, ' $1')}</p>
                      <p className="text-lg font-semibold text-gray-900">{String(value)}</p>
                    </div>
                  ))}
              </div>
              {latestEvaluation.scores?.otherNotes && (
                <div className="text-xs text-gray-600">Notes: {latestEvaluation.scores.otherNotes}</div>
              )}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-gray-200 p-4 text-sm text-gray-500">
              No supplier evaluations captured yet.
            </p>
          )
        )}

        {tab === 'contracts' && (
          <SupplierContracts supplierId={supplierId} supplierName={supplier.companyName} />
        )}
      </section>

      <Modal
        isOpen={!!pendingAction}
        onClose={() => { if (!saving) closePendingAction(); }}
        title={
          pendingAction === 'suspend' ? 'Suspend this supplier?'
            : pendingAction === 'reactivate' ? 'Reactivate this supplier?'
              : pendingAction === 'dormant' ? 'Mark this supplier as dormant?'
                : pendingAction === 'reinstate' ? 'Lift this blacklisting?'
                  : pendingAction === 'approveActivation' ? 'Approve this activation?'
                    : pendingAction === 'returnActivation' ? 'Return this activation request?'
                      : pendingAction === 'rejectRegistration' ? 'Reject this registration?'
                        : pendingAction === 'reopenRegistration' ? 'Reopen this registration?'
                          : 'Blacklist this supplier?'
        }
        subtitle={supplier.companyName}
        footer={
          <>
            <button
              type="button"
              onClick={closePendingAction}
              disabled={saving}
              className="px-3 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirmPendingAction}
              disabled={saving}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-50 ${
                pendingAction === 'blacklist' || pendingAction === 'rejectRegistration'
                  ? 'border border-red-200 text-red-700 hover:bg-red-50'
                  : 'bg-primary text-white hover:bg-primary-dark'
              }`}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Confirm
            </button>
          </>
        }
      >
        <div ref={decisionForm.formRef}>
        {pendingAction === 'approveActivation' ? (
          <div className="space-y-2 text-sm text-gray-600">
            <p>
              The supplier becomes active and spend-authorised: it can be awarded work and paid. Submitted by {requesterName}.
            </p>
            {activationRequest?.kysOverride && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                KYS is incomplete. Approving grants the KYS override in your name: {activationRequest.kysOverrideReason}
              </p>
            )}
          </div>
        ) : pendingAction === 'suspend' || REASONED_ACTIONS.includes(pendingAction) ? (
          <>
            {pendingAction === 'reinstate' && (
              <p className="text-sm text-gray-600 mb-3">
                The supplier returns to pending and must be submitted for activation, and approved by someone else, before they can be awarded work.
              </p>
            )}
            {pendingAction === 'returnActivation' && (
              <p className="text-sm text-gray-600 mb-3">
                The request goes back to {requesterName}. The supplier stays pending and can be submitted again.
              </p>
            )}
            {pendingAction === 'rejectRegistration' && (
              <p className="text-sm text-gray-600 mb-3">
                The supplier cannot be invited, quote or be awarded work. They are told the reason and can still sign in.
              </p>
            )}
            {pendingAction === 'reopenRegistration' && (
              <p className="text-sm text-gray-600 mb-3">
                The registration returns to pending, from where it must be submitted for activation and approved.
              </p>
            )}
            <textarea
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              rows={3}
              placeholder={
                pendingAction === 'blacklist' ? 'Reason for blacklisting (required)'
                  : pendingAction === 'reinstate' ? 'Reason for lifting the blacklisting (required)'
                    : pendingAction === 'returnActivation' ? 'Why it is being returned (required)'
                      : pendingAction === 'rejectRegistration' ? 'Reason for rejecting — the supplier is shown this (required)'
                        : pendingAction === 'reopenRegistration' ? 'Reason for reopening (required)'
                          : 'Reason for suspension (required)'
              }
              maxLength={TEXT_LIMITS.long}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              {...decisionForm.invalid('reason')}
            />
            <FieldError message={decisionForm.errors.reason} />
          </>
        ) : (
          <p className="text-sm text-gray-600">
            {pendingAction === 'reactivate'
              ? 'The supplier can be invited to RFQs and receive orders again.'
              : 'The supplier stays on the register but is set aside until reactivated.'}
          </p>
        )}
        {/* Approving sends no reason; anything the API says about it shows here. */}
        {!(pendingAction === 'suspend' || REASONED_ACTIONS.includes(pendingAction)) && (
          <FieldError message={decisionForm.errors.reason || decisionForm.errors.notes} />
        )}
        </div>
      </Modal>

      <Modal
        isOpen={showSubmitModal}
        onClose={() => { if (!kysSaving) setShowSubmitModal(false); }}
        title="Submit for activation"
        subtitle={supplier.companyName}
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowSubmitModal(false)}
              disabled={kysSaving}
              className="px-3 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitForActivation}
              disabled={kysSaving}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg bg-primary text-white hover:bg-primary-dark transition-colors disabled:opacity-50"
            >
              {kysSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Submit
            </button>
          </>
        }
      >
        <div ref={submitForm.formRef} className="space-y-3 text-sm">
          <p className="text-gray-600">
            The Head of Procurement or the COO — not you — approves the activation. Until then the supplier stays pending: it may be invited to quote, but not awarded work.
          </p>
          {!completion.isComplete && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 space-y-1">
              <p className="font-medium">
                KYS is incomplete for this tier ({completion.ticked}/{completion.keys.length} required checks). Missing:
              </p>
              <ul className="list-disc pl-5 text-xs space-y-0.5">
                {completion.missing.map((key: string) => <li key={key}>{KYS_LABELS[key] || key}</li>)}
              </ul>
            </div>
          )}
          {!completion.isComplete && (
            <div>
              <textarea
                value={submitOverrideReason}
                onChange={(e) => setSubmitOverrideReason(e.target.value)}
                rows={3}
                maxLength={TEXT_LIMITS.long}
                placeholder="Reason for the KYS override (required) — the approver sees it"
                className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-200"
                {...submitForm.invalid('kysOverrideReason')}
              />
              <FieldError message={submitForm.errors.kysOverrideReason} />
            </div>
          )}
          <div>
            <textarea
              value={submitNotes}
              onChange={(e) => setSubmitNotes(e.target.value)}
              rows={2}
              maxLength={TEXT_LIMITS.long}
              placeholder="Notes for the approver (optional)"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              {...submitForm.invalid('notes')}
            />
            <FieldError message={submitForm.errors.notes} />
          </div>
        </div>
      </Modal>
      {promptElement}
    </div>
  );
}
