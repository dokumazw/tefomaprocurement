import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import api, { supplierAPI } from '../../lib/api';
import { ShoppingCart, CheckCircle, Truck, Download, Loader2 } from 'lucide-react';
import ViewButton from '../../components/ViewButton';
import Modal, { ModalFooter } from '../../components/Modal';
import PageHeader from '../../components/PageHeader';
import FactsCard from '../../components/supplier/FactsCard';
import Pagination from '../../components/Pagination';
import TableSkeleton from '../../components/TableSkeleton';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../../lib/pagination';
import { formatCurrency } from '../../lib/constants';
import { getCurrentSbuCurrency } from '../../lib/sbu';
import { supplierPoNext } from '../../lib/supplierJourney';
import { SubmitInvoiceDrawer } from '../../components/InvoiceForm';
import { dateKey, todayKey, validatePurchaseOrderAcknowledgement } from '@fossil/shared';
import { paymentBasisLabel } from '@fossil/shared';
import FieldError from '../../components/FieldError';
import { useFormValidation } from '../../lib/useFormValidation';
import ResponsiveTable from '../../components/ResponsiveTable';

const statusColors: any = {
  draft: 'bg-gray-100 text-gray-700',
  pending_finance: 'bg-amber-100 text-amber-700',
  pending_coo: 'bg-purple-100 text-purple-700',
  approved: 'bg-blue-100 text-blue-700',
  rejected: 'bg-red-100 text-red-700',
  issued: 'bg-green-100 text-green-700',
  partially_received: 'bg-cyan-100 text-cyan-700',
  completed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-gray-100 text-gray-700',
  // Legacy statuses for backward compatibility
  sent: 'bg-blue-100 text-blue-700',
  acknowledged: 'bg-amber-100 text-amber-700',
  in_progress: 'bg-purple-100 text-purple-700',
  shipped: 'bg-indigo-100 text-indigo-700',
  delivered: 'bg-green-100 text-green-700'
};

export default function MyPurchaseOrders() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState<any>(true);
  const [selectedPO, setSelectedPO] = useState<any>(null);
  const [showViewModal, setShowViewModal] = useState<any>(false);
  const [showAcknowledgeModal, setShowAcknowledgeModal] = useState<any>(false);
  const [acknowledgeData, setAcknowledgeData] = useState<any>({
    deliveryNoteNumber: '',
    expectedDeliveryDate: ''
  });
  const acknowledgeForm = useFormValidation(validatePurchaseOrderAcknowledgement, acknowledgeData);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());
  // The order the invoice drawer is billing; null while it is closed.
  const [invoicingPoId, setInvoicingPoId] = useState<string | null>(null);
  // The order whose PDF is being fetched.
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    fetchMyPurchaseOrders();
  }, [page, limit]);

  const fetchMyPurchaseOrders = async () => {
    try {
      setLoading(true);
      const response = await api.get('/supplier/purchase-orders', { params: { page, limit } });
      if (response.data.success) {
        console.log('Purchase orders received:', response.data.data);
        setPurchaseOrders(response.data.data || []);
        setPagination(parsePagination(response.data.pagination));
      } else {
        console.error('Failed to fetch purchase orders:', response.data.message);
        showToast(response.data.message || 'Failed to load purchase orders', 'error');
      }
    } catch (error: any) {
      console.error('Failed to fetch purchase orders:', error);
      showToast(error.response?.data?.message || 'Failed to load purchase orders', 'error');
    } finally {
      setLoading(false);
    }
  };

  // The PDF needs the session's token, so it is fetched and saved from a blob
  // rather than linked to.
  const handleDownloadPdf = async (po: any) => {
    try {
      setDownloadingId(po._id);
      const res = await supplierAPI.printPurchaseOrder(po._id);
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${po.poNumber || 'purchase-order'}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error: any) {
      // Errors on a blob request arrive as a Blob, not parsed JSON.
      let message = 'Failed to download the purchase order';
      const payload = error.response?.data;
      if (payload instanceof Blob) {
        try {
          message = JSON.parse(await payload.text())?.message || message;
        } catch {
          /* keep default message */
        }
      }
      showToast(message, 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const openAcknowledgeModal = (po: any) => {
    setSelectedPO(po);
    // The order's own date is offered only while it is still ahead; once it
    // has passed, the supplier gives a new one or leaves it blank.
    const ordered = po.expectedDeliveryDate ? new Date(po.expectedDeliveryDate).toISOString().split('T')[0] : '';
    setAcknowledgeData({
      deliveryNoteNumber: '',
      expectedDeliveryDate: ordered && (dateKey(ordered) || '') >= todayKey() ? ordered : ''
    });
    acknowledgeForm.reset();
    setShowAcknowledgeModal(true);
  };

  const handleAcknowledge = async () => {
    if (!selectedPO) return;
    if (!acknowledgeForm.check()) return;

    try {
      await api.put(`/supplier/purchase-orders/${selectedPO._id}/acknowledge`, {
        deliveryNoteNumber: acknowledgeData.deliveryNoteNumber.trim() || undefined,
        expectedDeliveryDate: acknowledgeData.expectedDeliveryDate || undefined
      });
      showToast('Purchase order acknowledged — next, deliver the goods', 'success');
      setShowAcknowledgeModal(false);
      setAcknowledgeData({ deliveryNoteNumber: '', expectedDeliveryDate: '' });
      fetchMyPurchaseOrders();
      // Show the order again with its next step, rather than leaving the list.
      setSelectedPO({ ...selectedPO, isAcknowledged: true });
      setShowViewModal(true);
    } catch (error: any) {
      if (!acknowledgeForm.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to acknowledge', 'error');
      }
    }
  };

  return (
    <div className="p-8">
      <PageHeader
        title="My Purchase Orders"
        subtitle="View and manage received purchase orders"
      />

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-blue-50 rounded-2xl p-5 border border-blue-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-100 rounded-xl">
              <ShoppingCart className="h-6 w-6 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-blue-600">New Orders</p>
              <p className="text-2xl font-bold text-blue-700">
                {purchaseOrders.filter((po: any) => po.status === 'approved' || po.status === 'issued').length}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-amber-50 rounded-2xl p-5 border border-amber-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-100 rounded-xl">
              <Truck className="h-6 w-6 text-amber-600" />
            </div>
            <div>
              <p className="text-sm text-amber-600">In Progress</p>
              <p className="text-2xl font-bold text-amber-700">
                {purchaseOrders.filter((po: any) => ['issued', 'partially_received'].includes(po.status)).length}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-green-50 rounded-2xl p-5 border border-green-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-green-100 rounded-xl">
              <CheckCircle className="h-6 w-6 text-green-600" />
            </div>
            <div>
              <p className="text-sm text-green-600">Completed</p>
              <p className="text-2xl font-bold text-green-700">
                {purchaseOrders.filter((po: any) => po.status === 'completed').length}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Purchase Orders List */}
      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">PO #</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Items</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Total Value</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Delivery Expected</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={6} />
          ) : purchaseOrders.length === 0 ? (
            <tbody>
              <tr><td colSpan={6} className="text-center py-12 text-gray-500">
                <ShoppingCart className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                <p>No purchase orders received yet</p>
              </td></tr>
            </tbody>
          ) : (
            <tbody>
              {purchaseOrders.map((po: any) => (
                <tr key={po._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className="font-mono font-medium text-primary">
                      {po.poNumber}
                    </span>
                    <p className="text-xs text-gray-500 mt-1">
                      {po.issuedAt
                        ? new Date(po.issuedAt).toLocaleDateString('en-ZA')
                        : new Date(po.createdAt).toLocaleDateString('en-ZA')}
                    </p>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className="text-gray-600">{po.items?.length || 0} items</span>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className="font-semibold text-gray-900">
                      {formatCurrency(po.totalAmount, po.currency || getCurrentSbuCurrency())}
                    </span>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100 text-gray-500">
                    {po.expectedDeliveryDate
                      ? new Date(po.expectedDeliveryDate).toLocaleDateString('en-ZA')
                      : '-'}
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-medium capitalize ${statusColors[po.status] || statusColors.sent}`}>
                      {po.status?.replace('_', ' ') || 'Received'}
                    </span>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <div className="flex items-center gap-2">
                      <ViewButton
                        onClick={() => { setSelectedPO(po); setShowViewModal(true); }}
                      />
                      {(po.status === 'approved' || po.status === 'issued') && !po.isAcknowledged && (
                        <button
                          onClick={() => openAcknowledgeModal(po)}
                          className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                        >
                          Acknowledge
                        </button>
                      )}
                      {supplierPoNext(po)?.action === 'invoice' && (
                        <button
                          onClick={() => setInvoicingPoId(po._id)}
                          className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                        >
                          Submit invoice
                        </button>
                      )}
                      {po.isAcknowledged && (
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1.5 text-sm font-medium bg-green-100 text-green-700 rounded-lg">
                            Acknowledged
                          </span>
                          {po.status === 'issued' && (
                            <button
                              onClick={() => navigate('/app/my-deliveries')}
                              className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                            >
                              Manage Delivery
                            </button>
                          )}
                        </div>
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
        itemLabel="purchase orders"
      />}

      {/* Acknowledge Modal */}
      <Modal
        isOpen={showAcknowledgeModal}
        onClose={() => {
          setShowAcknowledgeModal(false);
          setAcknowledgeData({ deliveryNoteNumber: '', expectedDeliveryDate: '' });
        }}
        title="Acknowledge Purchase Order"
      >
        {selectedPO && (
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <p className="text-sm text-blue-800">
                <strong>PO Number:</strong> {selectedPO.poNumber}
              </p>
              <p className="text-sm text-blue-800 mt-1">
                <strong>Total Value:</strong> {formatCurrency(selectedPO.totalAmount, selectedPO.currency || getCurrentSbuCurrency())}
              </p>
            </div>

            <div>
              <p className="text-sm text-gray-700 mb-4">
                By acknowledging this purchase order, you confirm that you have received it and will proceed with delivery. 
                A pending delivery record will be created for tracking purposes.
              </p>
            </div>

            <div ref={acknowledgeForm.formRef} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Delivery Note Number <span className="text-gray-400">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={acknowledgeData.deliveryNoteNumber}
                  onChange={(e: any) => setAcknowledgeData({ ...acknowledgeData, deliveryNoteNumber: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-primary"
                  placeholder="Enter delivery note number if available"
                  maxLength={50}
                  {...acknowledgeForm.invalid('deliveryNoteNumber')}
                />
                <FieldError message={acknowledgeForm.errors.deliveryNoteNumber} />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Expected Delivery Date <span className="text-gray-400">(Optional)</span>
                </label>
                <input
                  type="date"
                  value={acknowledgeData.expectedDeliveryDate}
                  onChange={(e: any) => setAcknowledgeData({ ...acknowledgeData, expectedDeliveryDate: e.target.value })}
                  min={todayKey()}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-primary"
                  {...acknowledgeForm.invalid('expectedDeliveryDate')}
                />
                <FieldError message={acknowledgeForm.errors.expectedDeliveryDate} />
              </div>
            </div>

            <ModalFooter>
              <button
                onClick={() => {
                  setShowAcknowledgeModal(false);
                  setAcknowledgeData({ deliveryNoteNumber: '', expectedDeliveryDate: '' });
                }}
                className="px-4 py-2 text-sm font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAcknowledge}
                className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
              >
                Confirm Acknowledgment
              </button>
            </ModalFooter>
          </div>
        )}
      </Modal>

      {/* View Modal */}
      <Modal
        isOpen={showViewModal}
        onClose={() => setShowViewModal(false)}
        title="Purchase Order Details"
        size="xl"
      >
        {selectedPO && (
          <div className="space-y-5">
            {/* Acknowledgment Info */}
            {selectedPO.isAcknowledged && (selectedPO.status === 'issued' || selectedPO.status === 'approved') && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle className="h-5 w-5 text-green-600 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-medium text-green-800">
                      Purchase Order Acknowledged
                      {selectedPO.acknowledgedAt && (
                        <span className="font-normal text-green-700">
                          {' '}on {new Date(selectedPO.acknowledgedAt).toLocaleDateString('en-ZA')}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-green-700 mt-2">
                      <strong>Next Steps:</strong>
                    </p>
                    <ol className="text-sm text-green-700 mt-1 space-y-1 list-decimal list-inside ml-2">
                      <li>Prepare and deliver the goods to the delivery address specified below</li>
                      <li>Stores will receive the goods and check them against this PO</li>
                      <li>Stores will record a GRV (Goods Received Voucher), and you will be told what was accepted or rejected</li>
                      <li>Follow the delivery under <strong>"My Deliveries"</strong>, where it shows as pending until Stores receives the goods</li>
                    </ol>
                    <p className="text-xs text-green-600 mt-2 italic">
                      Note: Acknowledging this order created a pending delivery record for it. Stores completes that record with a GRV when the goods physically arrive.
                    </p>
                  </div>
                </div>
              </div>
            )}
            <FactsCard
              facts={[
                { label: 'PO number', value: <span className="font-mono text-primary">{selectedPO.poNumber}</span> },
                { label: 'Total value', value: formatCurrency(selectedPO.totalAmount, selectedPO.currency || getCurrentSbuCurrency()) },
                {
                  label: 'Status',
                  value: (
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${statusColors[selectedPO.status]}`}>
                      {selectedPO.status?.replace('_', ' ')}
                    </span>
                  )
                },
                {
                  label: 'Expected delivery',
                  value: selectedPO.expectedDeliveryDate
                    ? new Date(selectedPO.expectedDeliveryDate).toLocaleDateString('en-ZA')
                    : 'Not specified'
                },
                // Cash or credit, as the order document states it.
                { label: 'Payment', value: paymentBasisLabel(selectedPO.paymentBasis, selectedPO.creditDays) },
                { label: 'Payment terms', value: selectedPO.paymentTerms || 'Net 30' },
                ...(selectedPO.deliveryAddress
                  ? [{
                      label: 'Delivery address',
                      wide: true,
                      value: typeof selectedPO.deliveryAddress === 'string'
                        ? selectedPO.deliveryAddress
                        : `${selectedPO.deliveryAddress.street || ''}, ${selectedPO.deliveryAddress.city || ''}, ${selectedPO.deliveryAddress.province || ''} ${selectedPO.deliveryAddress.postalCode || ''}`.trim().replace(/^,\s*|,\s*$/g, '')
                    }]
                  : [])
              ]}
            />

            <div>
              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 className="text-sm font-semibold text-gray-900">Order items</h3>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(selectedPO)}
                  disabled={downloadingId === selectedPO._id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                >
                  {downloadingId === selectedPO._id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  Download PDF
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Item</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Qty</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Unit Price</th>
                      <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedPO.items?.map((item: any, index: any) => (
                      <tr key={index} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                        <td className="py-2 px-3 border-b border-gray-100 font-medium">{item.description}</td>
                        <td className="py-2 px-3 border-b border-gray-100">{item.quantity} {item.unit}</td>
                        <td className="py-2 px-3 border-b border-gray-100">
                          {formatCurrency(item.unitPrice, selectedPO.currency || getCurrentSbuCurrency())}
                        </td>
                        <td className="py-2 px-3 border-b border-gray-100 font-medium">
                          {formatCurrency(item.totalPrice || item.quantity * item.unitPrice, selectedPO.currency || getCurrentSbuCurrency())}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <SubmitInvoiceDrawer
        isOpen={invoicingPoId !== null}
        purchaseOrderId={invoicingPoId}
        onClose={() => setInvoicingPoId(null)}
        onSaved={() => {
          setInvoicingPoId(null);
          // The order's next step moves on from "Submit invoice".
          fetchMyPurchaseOrders();
        }}
      />
    </div>
  );
}

