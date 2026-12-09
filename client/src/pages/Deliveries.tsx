import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  STORES_TEXT_LIMITS,
  TEXT_LIMITS,
  firstError,
  hasErrors,
  validateDeliveryAcceptance,
  validateGoodsReceipt,
  type FieldErrors
} from '@fossil/shared';
import { useToast } from '../components/Toast';
import FieldError from '../components/FieldError';
import { serverFieldErrors, useFormValidation } from '../lib/useFormValidation';
import api, { storesAPI } from '../lib/api';
import {
  Plus, Search, Truck, CheckCircle,
  Loader2, Package, Calendar, FileText, AlertCircle, Clock, Printer
} from 'lucide-react';
import ViewButton from '../components/ViewButton';
import PageHeader from '../components/PageHeader';
import Modal, { ModalFooter } from '../components/Modal';
import Drawer from '../components/Drawer';
import TableSkeleton from '../components/TableSkeleton';
import { formatCurrency } from '../lib/constants';
import { personName } from '../lib/people';
import Pagination from '../components/Pagination';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import { FormSteps, FormStepNav } from '../components/FormSteps';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { goodsReturnBalance } from '@fossil/shared';
import GoodsReturnMarker from '../components/goodsReturns/GoodsReturnMarker';
import GoodsReturnsPanel from '../components/goodsReturns/GoodsReturnsPanel';
import GoodsReturnsRegister from '../components/goodsReturns/GoodsReturnsRegister';
import RecordGoodsReturnDrawer from '../components/goodsReturns/RecordGoodsReturnDrawer';
import ResponsiveTable from '../components/ResponsiveTable';

const statusColors: any = {
  pending: 'bg-yellow-100 text-yellow-700',
  received: 'bg-blue-100 text-blue-700',
  inspected: 'bg-purple-100 text-purple-700',
  accepted: 'bg-green-100 text-green-700',
  partially_accepted: 'bg-amber-100 text-amber-700',
  rejected: 'bg-red-100 text-red-700'
};

const RECEIVE_STEPS = [
  { label: 'Delivery', description: 'Delivery note and driver' },
  { label: 'Count items', description: 'Quantities received' },
  { label: 'Inspection', description: 'Inspector, witnesses, hazards' },
  { label: 'Review & receive', description: 'Check, then confirm receipt' }
];

const INSPECTED_STATUSES = ['inspected', 'accepted', 'partially_accepted', 'rejected'];

/** The receiving step a field is entered on: delivery and driver, the count, then the inspection. */
const receiveStepOf = (field: string) =>
  field === 'items' || field.startsWith('items.')
    ? 1
    : /^(inspectedBy|witnesses\.|msdsReference)/.test(field)
    ? 2
    : 0;

/** Fields the receiving form has a box for; a problem with any other is shown as a toast. */
const RECEIVE_FIELDS_WITH_BOXES =
  /^(deliveryNoteNumber|deliveredBy\.(name|idNumber|vehicleRegistration|contactNumber)|items|items\.\d+\.(quantityReceived|quantityRejected|rejectionReason)|inspectedByName|inspectedByDepartment|witnesses\.(mt|security|sheq)|msdsReference)$/;

/** Line errors keyed by what was sent (`items.0.quantityReceived`), moved onto the rows on screen. */
function toRowErrors(errors: FieldErrors, rowOf: number[]): FieldErrors {
  const out: FieldErrors = {};
  for (const [field, message] of Object.entries(errors)) {
    const match = /^items\.(\d+)\.(.+)$/.exec(field);
    const row = match ? rowOf[Number(match[1])] : undefined;
    out[match && row !== undefined ? `items.${row}.${match[2]}` : field] = message;
  }
  return out;
}

/** A delivery from the supplier's notice to goods in stock. */
const formatStatus = (status: any) => {
  return status?.replace('_', ' ').charAt(0).toUpperCase() + status?.replace('_', ' ').slice(1);
};

export default function Deliveries() {
  const { showToast } = useToast();
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [pendingPOs, setPendingPOs] = useState<any[]>([]);
  const [loading, setLoading] = useState<any>(true);
  const [searchTermInput, setSearchTerm] = useState<any>('');
  // The box shows what's typed; the list is fetched once typing pauses.
  const searchTerm = useDebouncedValue(searchTermInput);
  const [showReceiveModal, setShowReceiveModal] = useState<any>(false);
  const [showViewModal, setShowViewModal] = useState<any>(false);
  const [selectedDelivery, setSelectedDelivery] = useState<any>(null);
  const [selectedPO, setSelectedPO] = useState<any>(null);
  const [showAllPending, setShowAllPending] = useState(false);
  const [receiveData, setReceiveData] = useState<any>({
    deliveryNote: '',
    items: [],
    deliveredBy: { name: '', idNumber: '', vehicleRegistration: '', contactNumber: '' },
    // Rev 9 clause 6.6.2 puts the quality check with a department
    // representative, who is usually not a system user — so it is a name, not a
    // picker. Optional: left blank when nobody attended.
    inspectedByName: '',
    inspectedByDepartment: '',
    // Clause 6.8.5: functional witnesses at goods receipt
    witnesses: { mt: '', security: '', sheq: '' },
    hasHazardousMaterials: false,
    msdsReference: ''
  });
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [isReceiving, setIsReceiving] = useState<any>(false);
  const [receiveStep, setReceiveStep] = useState(0);
  const receiveTopRef = useRef<HTMLDivElement>(null);
  const [acceptNotes, setAcceptNotes] = useState('');
  const [acceptStatus, setAcceptStatus] = useState<'accepted' | 'partially_accepted' | 'rejected'>('accepted');
  const [isAccepting, setIsAccepting] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());
  // Rejected goods going back to the supplier: the list shown, the voucher
  // being returned, and a tick that makes the returns list read again.
  const [deliveriesView, setDeliveriesView] = useState<'deliveries' | 'returns'>('deliveries');
  const [returningDelivery, setReturningDelivery] = useState<any>(null);
  const [returnsRefresh, setReturnsRefresh] = useState(0);

  /**
   * The GRV as sent, for the rows given. The form checks every row, so its
   * messages land on the right line; only rows with something received are sent.
   */
  const receiptPayload = (data: any, rows: number[]) => ({
    purchaseOrderId: selectedPO?._id,
    deliveryNoteNumber: String(data.deliveryNote || '').trim(),
    deliveryDate: new Date().toISOString(),
    items: rows.map((index) => {
      const item = data.items[index];
      return {
        poItem: item._id, // The PO item ID
        description: item.description,
        quantityOrdered: item.quantity,
        quantityReceived: item.receivedQuantity || 0,
        quantityRejected: item.rejectedQuantity || 0,
        rejectionReason: (item.rejectedQuantity || 0) > 0 ? String(item.rejectionReason || '').trim() : undefined,
        condition: 'good'
      };
    }),
    deliveredBy: {
      name: String(data.deliveredBy?.name || '').trim(),
      idNumber: data.deliveredBy?.idNumber?.trim() || undefined,
      company: data.deliveredBy?.company?.trim() || undefined,
      vehicleRegistration: data.deliveredBy?.vehicleRegistration?.trim() || undefined,
      contactNumber: data.deliveredBy?.contactNumber?.trim() || undefined
    },
    inspectedByName: data.inspectedByName?.trim() || undefined,
    inspectedByDepartment: data.inspectedByDepartment?.trim() || undefined,
    witnesses: {
      mt: data.witnesses?.mt?.trim() || undefined,
      security: data.witnesses?.security?.trim() || undefined,
      sheq: data.witnesses?.sheq?.trim() || undefined
    },
    hasHazardousMaterials: Boolean(data.hasHazardousMaterials),
    msdsReference: data.msdsReference?.trim() || undefined,
    notes: ''
  });
  // What is still due on each order line; a line may not receive more.
  const outstanding = useMemo(
    () =>
      selectedPO
        ? (Object.fromEntries(
            (selectedPO.items || []).map((item: any) => [
              String(item._id),
              Math.max(0, (item.quantity || 0) - (item.quantityReceived || 0))
            ])
          ) as Record<string, number>)
        : undefined,
    [selectedPO]
  );
  const receiveErrors = (data: any) =>
    validateGoodsReceipt(receiptPayload(data, (data.items || []).map((_: any, index: number) => index)), { outstanding });
  // Next checks the step on screen; the last step checks them all.
  const receiveCheck = useFormValidation((data: any) => {
    const errors = receiveErrors(data);
    if (receiveStep >= RECEIVE_STEPS.length - 1) return errors;
    return Object.fromEntries(Object.entries(errors).filter(([field]) => receiveStepOf(field) === receiveStep));
  }, receiveData);
  const acceptCheck = useFormValidation(validateDeliveryAcceptance, { status: acceptStatus, notes: acceptNotes });

  useEffect(() => {
    setPage(1);
  }, [searchTerm]);

  useEffect(() => {
    fetchData();
  }, [page, limit, searchTerm]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [deliveriesRes, posRes] = await Promise.allSettled([
        api.get('/stores/deliveries', { params: { search: searchTerm, page, limit } }),
        api.get('/stores/pending-deliveries')
      ]);
      
      if (deliveriesRes.status === 'fulfilled' && deliveriesRes.value.data.success) {
        setDeliveries(deliveriesRes.value.data.data || []);
        setPagination(parsePagination(deliveriesRes.value.data.pagination));
      } else if (deliveriesRes.status === 'rejected') {
        showToast(deliveriesRes.reason?.response?.data?.message || 'Failed to load deliveries', 'error');
      }
      
      if (posRes.status === 'fulfilled' && posRes.value.data.success) {
        setPendingPOs(posRes.value.data.data || []);
      } else if (posRes.status === 'rejected') {
        setPendingPOs([]);
      }
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load deliveries', 'error');
    } finally {
      setLoading(false);
    }
  };

  const openReceiveModal = (po: any) => {
    setSelectedPO(po);
    setReceiveData({
      deliveryNote: po.pendingDelivery?.deliveryNoteNumber || '',
      deliveredBy: {
        name: '',
        idNumber: '',
        company: po.supplier?.companyName || '',
        vehicleRegistration: '',
        contactNumber: ''
      },
      items: po.items.map((item: any) => ({
        _id: item._id,
        description: item.description,
        quantity: item.quantity,
        quantityReceived: item.quantityReceived || 0,
        unit: item.unit,
        receivedQuantity: item.quantity - (item.quantityReceived || 0),
        rejectedQuantity: 0,
        rejectionReason: ''
      }))
    });
    setReceiveStep(0);
    receiveCheck.reset();
    setShowReceiveModal(true);
  };

  /** Moves to a step; its messages start afresh unless the move is to show them. */
  const goToReceiveStep = (step: number, keepErrors = false) => {
    setReceiveStep(step);
    if (!keepErrors) receiveCheck.reset();
    receiveTopRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // Each step of the receiving form checks its own fields before moving on;
  // handleReceive checks them all so a jump back and forth cannot skip them.
  const nextReceiveStep = () => {
    if (receiveCheck.check()) goToReceiveStep(receiveStep + 1);
  };

  /** Opens the earliest step with a problem, so its messages show; a problem with no box is a toast. */
  const showReceiveProblems = (errors: FieldErrors) => {
    const boxed = Object.keys(errors).filter((field) => RECEIVE_FIELDS_WITH_BOXES.test(field));
    if (boxed.length === 0) {
      showToast(firstError(errors), 'error');
      return;
    }
    const step = Math.min(...boxed.map(receiveStepOf));
    if (step !== receiveStep) goToReceiveStep(step, true);
  };

  const handleReceive = async () => {
    const all = receiveErrors(receiveData);
    if (hasErrors(all)) {
      showReceiveProblems(all);
      receiveCheck.check();
      return;
    }
    // Only rows with something received are sent; sentRows maps each sent line back to its row.
    const sentRows = receiveData.items
      .map((_: any, index: number) => index)
      .filter((index: number) => receiveData.items[index].receivedQuantity > 0);
    try {
      setIsReceiving(true);
      const res = await api.post('/stores/deliveries', receiptPayload(receiveData, sentRows));

      showToast(res.data?.message || 'Goods received successfully', 'success');
      setShowReceiveModal(false);
      setReceiveData({
        deliveryNote: '',
        items: [],
        deliveredBy: { name: '', idNumber: '', vehicleRegistration: '', contactNumber: '' }
      });
      fetchData();
      // Open the new GRV, where the next step (accepting or printing it) is.
      const created = res.data?.data;
      if (created?._id) {
        setSelectedDelivery({
          ...created,
          purchaseOrder: { _id: selectedPO._id, poNumber: selectedPO.poNumber, supplier: selectedPO.supplier },
          supplier: selectedPO.supplier,
          items: (created.items || []).map((item: any) => ({
            ...item,
            orderedQuantity: item.orderedQuantity ?? item.quantityOrdered,
            receivedQuantity: item.receivedQuantity ?? item.quantityReceived
          }))
        });
        setAcceptStatus('accepted');
        setAcceptNotes('');
        acceptCheck.reset();
        setShowViewModal(true);
      }
    } catch (error: any) {
      const fields = serverFieldErrors(error);
      if (fields) {
        const onRows = toRowErrors(fields, sentRows);
        showReceiveProblems(onRows);
        receiveCheck.fromServer({ response: { data: { errors: onRows } } });
      } else {
        showToast(error.response?.data?.message || 'Failed to receive goods', 'error');
      }
    } finally {
      setIsReceiving(false);
    }
  };

  const updateDeliveredBy = (field: string, value: string) => {
    setReceiveData((prev: any) => ({
      ...prev,
      deliveredBy: { ...prev.deliveredBy, [field]: value }
    }));
  };

  const updateReceivedQty = (index: any, qty: any) => {
    const newItems = [...receiveData.items];
    newItems[index].receivedQuantity = parseInt(qty) || 0;
    setReceiveData({ ...receiveData, items: newItems });
  };

  // Rejected goods are counted on the GRV but stay out of stock and remain
  // owed by the supplier, who is told why and given five days to collect them.
  const updateRejectedQty = (index: any, qty: any) => {
    const newItems = [...receiveData.items];
    newItems[index].rejectedQuantity = Math.max(0, parseInt(qty) || 0);
    setReceiveData({ ...receiveData, items: newItems });
  };

  const updateRejectionReason = (index: any, reason: string) => {
    const newItems = [...receiveData.items];
    newItems[index].rejectionReason = reason;
    setReceiveData({ ...receiveData, items: newItems });
  };

  const canAcceptDelivery = (delivery: any) =>
    ['received', 'inspected'].includes(delivery?.status);

  const canPrintGrv = (delivery: any) => delivery?.status && delivery.status !== 'pending';

  const handlePrintGrv = async (delivery: any) => {
    try {
      setPrintingId(delivery._id);
      const res = await storesAPI.printGrv(delivery._id);
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const win = window.open(url, '_blank');
      if (win) {
        // Give the viewer a moment to render before invoking the print dialog
        win.addEventListener('load', () => win.print());
      } else {
        // Popup blocked — fall back to a download
        const link = document.createElement('a');
        link.href = url;
        link.download = `${delivery.grvNumber || 'GRV'}.pdf`;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error: any) {
      // Errors on a blob request arrive as a Blob, not parsed JSON
      let message = 'Failed to generate GRV';
      const payload = error.response?.data;
      if (payload instanceof Blob) {
        try {
          message = JSON.parse(await payload.text())?.message || message;
        } catch {
          /* keep default message */
        }
      } else if (payload?.message) {
        message = payload.message;
      }
      showToast(message, 'error');
    } finally {
      setPrintingId(null);
    }
  };

  const openAcceptFlow = (delivery: any) => {
    setSelectedDelivery(delivery);
    setAcceptStatus('accepted');
    setAcceptNotes('');
    acceptCheck.reset();
    setShowViewModal(true);
  };

  const handleAcceptDelivery = async () => {
    if (!selectedDelivery) return;
    if (!acceptCheck.check()) return;
    try {
      setIsAccepting(true);
      await storesAPI.acceptDelivery(selectedDelivery._id, {
        status: acceptStatus,
        notes: acceptNotes.trim() || undefined
      });
      showToast(
        acceptStatus === 'rejected'
          ? 'Delivery rejected'
          : 'Delivery accepted — stock updated',
        'success'
      );
      setShowViewModal(false);
      setSelectedDelivery(null);
      fetchData();
    } catch (error: any) {
      if (!acceptCheck.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to update delivery', 'error');
      }
    } finally {
      setIsAccepting(false);
    }
  };

  /** After a return: read both lists again, and show it on the voucher if it is open. */
  const handleReturnSaved = (row: any) => {
    fetchData();
    setReturnsRefresh((tick) => tick + 1);
    if (row && selectedDelivery && String(selectedDelivery._id) === String(row._id)) {
      setSelectedDelivery((prev: any) => (prev ? { ...prev, returns: row.returns } : prev));
    }
  };

  return (
    <div className="p-8">
      <PageHeader
        title="Goods Receiving (GRV)"
        subtitle="Receive and record deliveries"
      />

      {/* Pending Deliveries Alert */}
      {pendingPOs.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-6">
          <div className="flex items-center gap-3">
            <Truck className="h-6 w-6 text-amber-600" />
            <div className="flex-1">
              <p className="font-medium text-amber-800">
                {pendingPOs.length} Purchase Order{pendingPOs.length > 1 ? 's' : ''} awaiting delivery
              </p>
              <p className="text-sm text-amber-600">Click "Receive" to record incoming goods</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {(showAllPending ? pendingPOs : pendingPOs.slice(0, 3)).map((po: any) => (
              <div key={po._id} className="flex items-center justify-between bg-white rounded-xl p-3">
                <div>
                  <span className="font-mono text-sm font-medium text-primary">{po.poNumber}</span>
                  <span className="text-sm text-gray-500 ml-3">{po.supplier?.companyName}</span>
                </div>
                <button
                  onClick={() => openReceiveModal(po)}
                  className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                >
                  Receive
                </button>
              </div>
            ))}
            {pendingPOs.length > 3 && (
              <button
                onClick={() => setShowAllPending((shown) => !shown)}
                className="text-sm font-medium text-amber-800 hover:underline"
              >
                {showAllPending ? 'Show fewer' : `Show all ${pendingPOs.length}`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* All deliveries, or just the rejected goods going back */}
      <div className="mb-4 inline-flex gap-1 p-1 bg-gray-100 rounded-xl">
        {([['deliveries', 'Deliveries'], ['returns', 'Returns to supplier']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setDeliveriesView(value)}
            className={`px-4 py-1.5 text-sm font-medium rounded-lg ${deliveriesView === value ? 'bg-white text-primary shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className={`mb-4 md:justify-end ${deliveriesView === 'returns' ? 'hidden' : 'flex'}`}>
        <div className="relative w-full sm:w-52">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search deliveries..."
            value={searchTermInput}
            onChange={(e: any) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-[7px] text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>
      </div>

      {/* Deliveries List */}
      <div hidden={deliveriesView === 'returns'}>
        <div className="px-4 py-3 border-b border-gray-100">
          <h2 className="font-semibold text-gray-900">Recent Deliveries</h2>
        </div>
        
          <ResponsiveTable>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">GRV #</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">PO #</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Supplier</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Delivery Note</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Items</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Date</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              {loading ? (
                <TableSkeleton cols={8} />
              ) : deliveries.length === 0 ? (
                <tbody><tr><td colSpan={8} className="text-center py-12 text-gray-500">
                  <Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p>No deliveries recorded yet</p>
                </td></tr></tbody>
              ) : (
              <tbody>
                {deliveries.map((delivery: any) => (
                  <tr key={delivery._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                    <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                      {delivery.status === 'pending' ? (
                        <span className="text-yellow-600 italic">Awaiting GRV</span>
                      ) : (
                        <span className="font-mono font-medium text-primary">
                          {delivery.grvNumber || '-'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                      <span className="font-mono text-gray-600">
                        {delivery.purchaseOrder?.poNumber || '-'}
                      </span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <p className="text-gray-900">{delivery.supplier?.companyName || delivery.purchaseOrder?.supplier?.companyName || '-'}</p>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className="text-gray-600">
                        {delivery.deliveryNoteNumber || (delivery.status === 'pending' ? 'Not yet provided' : '-')}
                      </span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[delivery.status] || statusColors.received}`}>
                        {formatStatus(delivery.status)}
                      </span>
                      <GoodsReturnMarker delivery={delivery} className="ml-1.5" />
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                      <span className="text-gray-600">{delivery.items?.length || 0} items</span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 text-gray-500 whitespace-nowrap">
                      {delivery.status === 'pending' && delivery.expectedDeliveryDate ? (
                        <span>Expected: {new Date(delivery.expectedDeliveryDate).toLocaleDateString('en-ZA')}</span>
                      ) : (
                        new Date(delivery.deliveryDate || delivery.createdAt).toLocaleDateString('en-ZA')
                      )}
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <div className="flex items-center gap-2">
                        <ViewButton
                          size="xs"
                          showIcon={false}
                          onClick={() => { setSelectedDelivery(delivery); acceptCheck.reset(); setShowViewModal(true); }}
                        />
                        {canAcceptDelivery(delivery) && (
                          <button
                            onClick={() => openAcceptFlow(delivery)}
                            className="px-2 py-1 text-xs font-medium border border-primary rounded bg-primary text-white hover:bg-primary-dark transition-colors"
                          >
                            Accept
                          </button>
                        )}
                        {canPrintGrv(delivery) && (
                          <button
                            onClick={() => handlePrintGrv(delivery)}
                            disabled={printingId === delivery._id}
                            title="Print GRV"
                            className="flex items-center gap-1 px-2 py-1 text-xs font-medium border border-gray-300 text-gray-700 rounded hover:bg-gray-50 transition-colors disabled:opacity-50"
                          >
                            {printingId === delivery._id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Printer className="h-3.5 w-3.5" />
                            )}
                            Print
                          </button>
                        )}
                        {goodsReturnBalance(delivery).outstanding > 0 && (
                          <button
                            onClick={() => setReturningDelivery(delivery)}
                            className="px-2 py-1 text-xs font-medium border border-gray-300 text-gray-700 rounded hover:bg-gray-50 transition-colors whitespace-nowrap"
                          >
                            Record return
                          </button>
                        )}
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
            itemLabel="deliveries"
          />}
      </div>

      {deliveriesView === 'returns' && (
        <GoodsReturnsRegister onRecord={setReturningDelivery} refreshKey={returnsRefresh} />
      )}

      {/* Receive drawer — one step per part of the paper GRV */}
      <Drawer
        isOpen={showReceiveModal}
        onClose={() => setShowReceiveModal(false)}
        title="Receive Goods"
        size="xl"
      >
        {selectedPO && (
          <form
            ref={receiveCheck.formRef}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              // Enter on an earlier step moves on rather than receiving early.
              if (receiveStep < RECEIVE_STEPS.length - 1) nextReceiveStep();
              else handleReceive();
            }}
          >
            <div ref={receiveTopRef} className="scroll-mt-4" />
            <FormSteps steps={RECEIVE_STEPS} current={receiveStep} onSelect={goToReceiveStep} variant="track" />
            <div className="space-y-6">
            <div className="bg-gray-50 rounded-xl p-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm text-gray-500">PO Number</label>
                  <p className="font-mono font-medium text-primary">{selectedPO.poNumber}</p>
                </div>
                <div>
                  <label className="text-sm text-gray-500">Supplier</label>
                  <p className="text-gray-900">{selectedPO.supplier?.companyName}</p>
                </div>
              </div>
            </div>

              {receiveStep === 0 && (
                <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Delivery Note Number <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={receiveData.deliveryNote}
                    onChange={(e: any) => setReceiveData({ ...receiveData, deliveryNote: e.target.value })}
                    placeholder={selectedPO.pendingDelivery?.deliveryNoteNumber || "Enter supplier's delivery note number"}
                    maxLength={STORES_TEXT_LIMITS.documentNumber}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
                    {...receiveCheck.invalid('deliveryNoteNumber')}
                  />
                  <FieldError message={receiveCheck.errors.deliveryNoteNumber} />
                  {selectedPO.pendingDelivery?.deliveryNoteNumber && (
                    <>
                      {receiveData.deliveryNote === selectedPO.pendingDelivery.deliveryNoteNumber ? (
                        <p className="text-xs text-blue-600 mt-1">
                          ℹ️ This matches the delivery note number provided by the supplier. Please verify it matches the physical delivery note document.
                        </p>
                      ) : receiveData.deliveryNote && receiveData.deliveryNote !== selectedPO.pendingDelivery.deliveryNoteNumber ? (
                        <p className="text-xs text-amber-600 mt-1">
                          ⚠️ Supplier provided: <strong>{selectedPO.pendingDelivery.deliveryNoteNumber}</strong> - The entered number differs. Please verify.
                        </p>
                      ) : (
                        <p className="text-xs text-blue-600 mt-1">
                          ℹ️ Supplier provided: <strong>{selectedPO.pendingDelivery.deliveryNoteNumber}</strong> - Pre-filled above. Please verify it matches the physical delivery note.
                        </p>
                      )}
                    </>
                  )}
                  <p className="text-xs text-gray-500 mt-1">
                    This is the number from the supplier's delivery note document that accompanies the goods.
                    {selectedPO.pendingDelivery?.deliveryNoteNumber ? ' The supplier has already provided a delivery note number above.' : ' If the supplier provided a delivery note number when acknowledging the PO, it will be pre-filled.'}
                  </p>
                </div>

                <div className="border border-gray-200 rounded-xl p-4">
                  <label className="block text-sm font-semibold text-gray-800 mb-1">
                    Delivered by <span className="text-red-500">*</span>
                  </label>
                  <p className="text-xs text-gray-500 mb-3">
                    Record the driver or supplier representative who physically handed over the goods.
                    This is printed on the GRV for signature.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">
                        Full name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={receiveData.deliveredBy?.name || ''}
                        onChange={(e: any) => updateDeliveredBy('name', e.target.value)}
                        maxLength={TEXT_LIMITS.name}
                        placeholder="e.g. John Moyo"
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('deliveredBy.name')}
                      />
                      <FieldError message={receiveCheck.errors['deliveredBy.name']} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">ID number</label>
                      <input
                        type="text"
                        value={receiveData.deliveredBy?.idNumber || ''}
                        onChange={(e: any) => updateDeliveredBy('idNumber', e.target.value)}
                        maxLength={STORES_TEXT_LIMITS.idNumber}
                        placeholder="National ID / licence"
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('deliveredBy.idNumber')}
                      />
                      <FieldError message={receiveCheck.errors['deliveredBy.idNumber']} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Vehicle registration</label>
                      <input
                        type="text"
                        value={receiveData.deliveredBy?.vehicleRegistration || ''}
                        onChange={(e: any) => updateDeliveredBy('vehicleRegistration', e.target.value)}
                        maxLength={STORES_TEXT_LIMITS.vehicle}
                        placeholder="e.g. AEB 1234"
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('deliveredBy.vehicleRegistration')}
                      />
                      <FieldError message={receiveCheck.errors['deliveredBy.vehicleRegistration']} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Contact number</label>
                      <input
                        type="text"
                        value={receiveData.deliveredBy?.contactNumber || ''}
                        onChange={(e: any) => updateDeliveredBy('contactNumber', e.target.value)}
                        maxLength={TEXT_LIMITS.phone}
                        placeholder="Phone number"
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('deliveredBy.contactNumber')}
                      />
                      <FieldError message={receiveCheck.errors['deliveredBy.contactNumber']} />
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 mt-3">
                    You are recorded as the receiving officer.
                  </p>
                </div>

                </>
              )}

              {receiveStep === 1 && (
                <>
                <div>
                  <label className="text-sm font-medium text-gray-700 mb-2 block">Items to Receive</label>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Ordered</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Received</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Rejected</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Reason for rejecting</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receiveData.items.map((item: any, index: any) => (
                          <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                            <td className="py-2 px-3 border-b border-gray-100">{item.description}</td>
                            <td className="py-2 px-3 border-b border-gray-100 whitespace-nowrap">
                              {item.quantity} {item.unit}
                              {item.quantityReceived > 0 && (
                                <span className="block text-xs text-gray-500">
                                  {item.quantity - item.quantityReceived} still due
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 border-b border-gray-100">
                              <input
                                type="number"
                                min="0"
                                max={item.quantity - (item.quantityReceived || 0)}
                                value={item.receivedQuantity}
                                onChange={(e: any) => updateReceivedQty(index, e.target.value)}
                                className="w-24 px-3 py-1.5 border border-gray-200 rounded-lg text-sm"
                                {...receiveCheck.invalid(`items.${index}.quantityReceived`)}
                              />
                              <FieldError message={receiveCheck.errors[`items.${index}.quantityReceived`]} />
                            </td>
                            <td className="py-2 px-3 border-b border-gray-100">
                              <input
                                type="number"
                                min="0"
                                max={item.receivedQuantity || 0}
                                value={item.rejectedQuantity || 0}
                                onChange={(e: any) => updateRejectedQty(index, e.target.value)}
                                className="w-20 px-3 py-1.5 border border-gray-200 rounded-lg text-sm"
                                {...receiveCheck.invalid(`items.${index}.quantityRejected`)}
                              />
                              <FieldError message={receiveCheck.errors[`items.${index}.quantityRejected`]} />
                            </td>
                            <td className="py-2 px-3 border-b border-gray-100">
                              <input
                                type="text"
                                value={item.rejectionReason || ''}
                                onChange={(e: any) => updateRejectionReason(index, e.target.value)}
                                disabled={!(item.rejectedQuantity > 0)}
                                placeholder={item.rejectedQuantity > 0 ? 'e.g. damaged in transit' : 'Nothing rejected'}
                                maxLength={TEXT_LIMITS.short}
                                className="w-48 px-3 py-1.5 border border-gray-200 rounded-lg text-sm disabled:bg-gray-50 disabled:text-gray-400"
                                {...receiveCheck.invalid(`items.${index}.rejectionReason`)}
                              />
                              <FieldError message={receiveCheck.errors[`items.${index}.rejectionReason`]} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <FieldError message={receiveCheck.errors.items} />
                </div>

                </>
              )}

              {receiveStep === 2 && (
                <>
                <div className="border border-gray-200 rounded-xl p-4">
                  <label className="block text-sm font-semibold text-gray-800 mb-1">
                    Inspected by <span className="text-gray-400 font-normal">(optional)</span>
                  </label>
                  <p className="text-xs text-gray-500 mb-3">
                    The department representative who checked the goods for damage and quality
                    (procedure clause 6.6.2). Leave blank if nobody attended — the GRV then prints an
                    empty block to sign by hand.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Full name</label>
                      <input
                        type="text"
                        value={receiveData.inspectedByName || ''}
                        onChange={(e: any) =>
                          setReceiveData((prev: any) => ({ ...prev, inspectedByName: e.target.value }))
                        }
                        placeholder="e.g. Tendai Chikwana"
                        maxLength={TEXT_LIMITS.name}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('inspectedByName')}
                      />
                      <FieldError message={receiveCheck.errors.inspectedByName} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Department</label>
                      <input
                        type="text"
                        value={receiveData.inspectedByDepartment || ''}
                        onChange={(e: any) =>
                          setReceiveData((prev: any) => ({ ...prev, inspectedByDepartment: e.target.value }))
                        }
                        placeholder="e.g. Workshop"
                        maxLength={TEXT_LIMITS.name}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('inspectedByDepartment')}
                      />
                      <FieldError message={receiveCheck.errors.inspectedByDepartment} />
                    </div>
                  </div>
                </div>

                {/* Clause 6.8.5 — functional witnesses */}
                <div className="border border-gray-200 rounded-xl p-4">
                  <p className="text-sm font-medium text-gray-700 mb-3">Witnesses present (§ 6.8.5)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {(['mt', 'security', 'sheq'] as const).map((role) => (
                      <div key={role}>
                        <label className="block text-xs font-medium text-gray-600 mb-1 uppercase">{role}</label>
                        <input
                          type="text"
                          value={receiveData.witnesses?.[role] || ''}
                          onChange={(e: any) =>
                            setReceiveData((prev: any) => ({
                              ...prev,
                              witnesses: { ...prev.witnesses, [role]: e.target.value }
                            }))
                          }
                          placeholder="Name"
                          maxLength={TEXT_LIMITS.name}
                          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                          {...receiveCheck.invalid(`witnesses.${role}`)}
                        />
                        <FieldError message={receiveCheck.errors[`witnesses.${role}`]} />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Clause 6.6.3 — hazardous materials */}
                <div className="border border-gray-200 rounded-xl p-4 space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(receiveData.hasHazardousMaterials)}
                      onChange={(e: any) =>
                        setReceiveData((prev: any) => ({ ...prev, hasHazardousMaterials: e.target.checked }))
                      }
                      className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-primary"
                    />
                    <span className="text-sm font-medium text-gray-700">Delivery contains hazardous materials (§ 6.6.3)</span>
                  </label>
                  {receiveData.hasHazardousMaterials && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">MSDS reference / document number</label>
                      <input
                        type="text"
                        value={receiveData.msdsReference || ''}
                        onChange={(e: any) =>
                          setReceiveData((prev: any) => ({ ...prev, msdsReference: e.target.value }))
                        }
                        placeholder="e.g. MSDS-2026-0042"
                        maxLength={STORES_TEXT_LIMITS.documentNumber}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        {...receiveCheck.invalid('msdsReference')}
                      />
                      <FieldError message={receiveCheck.errors.msdsReference} />
                    </div>
                  )}
                </div>

                </>
              )}

              {receiveStep === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">Delivery note</p>
                      <p className="font-medium text-gray-900">{receiveData.deliveryNote || '—'}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Delivered by</p>
                      <p className="font-medium text-gray-900">
                        {receiveData.deliveredBy?.name || '—'}
                        {receiveData.deliveredBy?.vehicleRegistration ? ` · ${receiveData.deliveredBy.vehicleRegistration}` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500">Inspected by</p>
                      <p className="font-medium text-gray-900">
                        {receiveData.inspectedByName?.trim()
                          ? `${receiveData.inspectedByName}${receiveData.inspectedByDepartment ? ` (${receiveData.inspectedByDepartment})` : ''}`
                          : 'Nobody attended — signed by hand on the GRV'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500">Witnesses</p>
                      <p className="font-medium text-gray-900">
                        {(['mt', 'security', 'sheq'] as const)
                          .filter((role) => receiveData.witnesses?.[role]?.trim())
                          .map((role) => `${role.toUpperCase()}: ${receiveData.witnesses[role]}`)
                          .join(' · ') || '—'}
                      </p>
                    </div>
                    {receiveData.hasHazardousMaterials && (
                      <div className="col-span-2">
                        <p className="text-gray-500">Hazardous materials</p>
                        <p className="font-medium text-amber-700">Yes — MSDS {receiveData.msdsReference || 'not recorded'}</p>
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Ordered</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Receiving now</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Rejected</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receiveData.items.map((item: any, index: any) => (
                          <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                            <td className="py-2 px-3 border-b border-gray-100">{item.description}</td>
                            <td className="py-2 px-3 border-b border-gray-100">{item.quantity} {item.unit}</td>
                            <td className={`py-2 px-3 border-b border-gray-100 font-medium ${item.receivedQuantity > 0 ? 'text-green-700' : 'text-gray-400'}`}>
                              {item.receivedQuantity} {item.unit}
                            </td>
                            <td className={`py-2 px-3 border-b border-gray-100 ${item.rejectedQuantity > 0 ? 'text-red-700 font-medium' : 'text-gray-400'}`}>
                              {item.rejectedQuantity > 0 ? `${item.rejectedQuantity} ${item.unit}: ${item.rejectionReason}` : 'None'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-gray-500">
                    Confirming records the GRV and moves the accepted goods into stock. Rejected goods stay
                    owed by the supplier, who is told why and has five days to collect them. Lines with
                    nothing received are left off.
                  </p>
                </div>
              )}
            </div>

            <FormStepNav
              current={receiveStep}
              total={RECEIVE_STEPS.length}
              onBack={() => goToReceiveStep(receiveStep - 1)}
              onNext={nextReceiveStep}
              onCancel={() => setShowReceiveModal(false)}
              finishLabel={isReceiving ? 'Processing...' : 'Confirm Receipt'}
              submitting={isReceiving}
              size="sm"
            />
          </form>
        )}
      </Drawer>

      {/* View Modal */}
      <Modal
        isOpen={showViewModal}
        onClose={() => setShowViewModal(false)}
        title="GRV Details"
        size="xl"
      >
        {selectedDelivery && (
          <div className="space-y-6">
            {selectedDelivery.status === 'pending' && (
              <div className="bg-yellow-50 rounded-xl p-4 border border-yellow-200">
                <div className="flex items-start gap-3">
                  <Clock className="h-5 w-5 text-yellow-600 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-medium text-yellow-800">Pending Delivery</p>
                    <p className="text-sm text-yellow-700 mt-1">
                      This delivery is pending. The supplier has acknowledged the Purchase Order and is preparing to deliver the goods. 
                      Once the goods arrive, you can receive them and update this delivery with a GRV number.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm text-gray-500">GRV Number</label>
                <p className="font-mono font-medium text-primary">
                  {selectedDelivery.status === 'pending' ? (
                    <span className="text-yellow-600 italic">Awaiting GRV</span>
                  ) : (
                    selectedDelivery.grvNumber || '-'
                  )}
                </p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Status</label>
                <p>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[selectedDelivery.status] || statusColors.received}`}>
                    {formatStatus(selectedDelivery.status)}
                  </span>
                </p>
              </div>
              <div>
                <label className="text-sm text-gray-500">PO Number</label>
                <p className="font-mono text-gray-900">{selectedDelivery.purchaseOrder?.poNumber || '-'}</p>
              </div>
              <div>
                <label className="text-sm text-gray-500">
                  {selectedDelivery.status === 'pending' ? 'Expected Delivery Date' : 'Delivery Date'}
                </label>
                <p className="text-gray-900">
                  {selectedDelivery.status === 'pending' && selectedDelivery.expectedDeliveryDate ? (
                    new Date(selectedDelivery.expectedDeliveryDate).toLocaleDateString('en-ZA')
                  ) : (
                    new Date(selectedDelivery.deliveryDate || selectedDelivery.createdAt).toLocaleDateString('en-ZA')
                  )}
                </p>
              </div>
              <div>
                <label className="text-sm text-gray-500">Delivery Note</label>
                <p className="text-gray-900">
                  {selectedDelivery.deliveryNoteNumber || (selectedDelivery.status === 'pending' ? 'Not yet provided' : '-')}
                </p>
              </div>
            </div>

            {/* Signatories */}
            {selectedDelivery.status !== 'pending' && (
              <div>
                <label className="text-sm text-gray-500 mb-2 block">Signatories</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="border border-gray-200 rounded-xl p-3">
                    <p className="text-xs font-semibold text-primary uppercase tracking-wide">Delivered by</p>
                    <p className="text-sm text-gray-900 mt-1">
                      {selectedDelivery.deliveredBy?.name || <span className="text-gray-400">Not recorded</span>}
                    </p>
                    {selectedDelivery.deliveredBy?.idNumber && (
                      <p className="text-xs text-gray-500 mt-0.5">ID: {selectedDelivery.deliveredBy.idNumber}</p>
                    )}
                    {selectedDelivery.deliveredBy?.vehicleRegistration && (
                      <p className="text-xs text-gray-500">Vehicle: {selectedDelivery.deliveredBy.vehicleRegistration}</p>
                    )}
                    {selectedDelivery.deliveredBy?.contactNumber && (
                      <p className="text-xs text-gray-500">Tel: {selectedDelivery.deliveredBy.contactNumber}</p>
                    )}
                  </div>

                  <div className="border border-gray-200 rounded-xl p-3">
                    <p className="text-xs font-semibold text-primary uppercase tracking-wide">Received by</p>
                    <p className="text-sm text-gray-900 mt-1">
                      {personName(selectedDelivery.receivedBy) || <span className="text-gray-400">Not recorded</span>}
                    </p>
                    {(selectedDelivery.receivedAt || selectedDelivery.deliveryDate) && (
                      <p className="text-xs text-gray-500 mt-0.5">
                        {new Date(selectedDelivery.receivedAt || selectedDelivery.deliveryDate).toLocaleString('en-ZA')}
                      </p>
                    )}
                  </div>

                  <div className="border border-gray-200 rounded-xl p-3">
                    <p className="text-xs font-semibold text-primary uppercase tracking-wide">Inspected by</p>
                    <p className="text-sm text-gray-900 mt-1">
                      {personName(selectedDelivery.inspectedBy) || <span className="text-gray-400">Pending inspection</span>}
                    </p>
                    {selectedDelivery.inspectedAt && (
                      <p className="text-xs text-gray-500 mt-0.5">
                        {new Date(selectedDelivery.inspectedAt).toLocaleString('en-ZA')}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="text-sm text-gray-500 mb-2 block">Items Received</label>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Ordered</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedDelivery.items?.map((item: any, index: any) => (
                      <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                        <td className="py-2 px-3 border-b border-gray-100">{item.description}</td>
                        {/* Saved GRVs store quantityOrdered/quantityReceived; a just-created one is mapped to the short names. */}
                        <td className="py-2 px-3 border-b border-gray-100">{item.orderedQuantity ?? item.quantityOrdered} {item.unit}</td>
                        <td className="py-2 px-3 border-b border-gray-100 font-medium text-green-600">
                          {item.receivedQuantity ?? item.quantityReceived} {item.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <GoodsReturnsPanel delivery={selectedDelivery} onRecord={setReturningDelivery} />

            {canPrintGrv(selectedDelivery) && (
              <div className="flex justify-end border-t border-gray-100 pt-4">
                <button
                  onClick={() => handlePrintGrv(selectedDelivery)}
                  disabled={printingId === selectedDelivery._id}
                  className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                >
                  {printingId === selectedDelivery._id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Printer className="h-4 w-4" />
                  )}
                  Print GRV
                </button>
              </div>
            )}

            {canAcceptDelivery(selectedDelivery) && (
              <div ref={acceptCheck.formRef} className="border-t border-gray-100 pt-6 space-y-4">
                <h3 className="font-semibold text-gray-900">Accept into stock</h3>
                <p className="text-sm text-gray-500">
                  Confirm inspection and move received goods into inventory.
                </p>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Decision</label>
                  <select
                    value={acceptStatus}
                    onChange={(e: any) => setAcceptStatus(e.target.value)}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary"
                    {...acceptCheck.invalid('status')}
                  >
                    <option value="accepted">Accept all (good condition)</option>
                    <option value="partially_accepted">Partially accept</option>
                    <option value="rejected">Reject delivery</option>
                  </select>
                  <FieldError message={acceptCheck.errors.status} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Notes (optional)</label>
                  <textarea
                    value={acceptNotes}
                    onChange={(e: any) => setAcceptNotes(e.target.value)}
                    rows={2}
                    maxLength={TEXT_LIMITS.long}
                    className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
                    placeholder="Inspection notes..."
                    {...acceptCheck.invalid('notes')}
                  />
                  <FieldError message={acceptCheck.errors.notes} />
                </div>
                <ModalFooter>
                  <button
                    onClick={handleAcceptDelivery}
                    disabled={isAccepting}
                    className="flex items-center gap-2 px-4 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
                  >
                    {isAccepting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                    Confirm {acceptStatus === 'rejected' ? 'Rejection' : 'Acceptance'}
                  </button>
                </ModalFooter>
              </div>
            )}
          </div>
        )}
      </Modal>

      <RecordGoodsReturnDrawer
        isOpen={!!returningDelivery}
        delivery={returningDelivery}
        onClose={() => setReturningDelivery(null)}
        onSaved={handleReturnSaved}
      />
    </div>
  );
}

