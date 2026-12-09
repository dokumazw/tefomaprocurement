import React, { useEffect, useRef, useState } from 'react';
import { Ban, Download, Eye, FileSignature, Loader2, Pencil, Plus, Upload } from 'lucide-react';
import { CONTRACT_DOCUMENT_EXTENSIONS, canManageContracts, firstError, validateContractDocument } from '@fossil/shared';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';
import { contractsAPI } from '../../services/contracts.service';
import { ContractFormModal, TerminateContractModal } from './ContractFormModal';
import {
  ContractFact,
  ContractStateBadge,
  contractPeriod,
  contractTiming,
  contractTypeLabel,
  contractValue,
  downloadContractDocument,
  fileSizeText,
  formatDay,
  openContractDocument,
  readFileAsDataUrl,
  type Contract
} from './contractUi';

const ACCEPT = CONTRACT_DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',');

/**
 * The Contracts section of a supplier's page. Procurement officers and the
 * Head of Procurement add, edit, attach documents and terminate; the COO,
 * finance and administrators read.
 */
export default function SupplierContracts({ supplierId, supplierName }: { supplierId: string; supplierName?: string }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canManage = canManageContracts(user);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<Contract | null>(null);
  const [adding, setAdding] = useState(false);
  const [terminating, setTerminating] = useState<Contract | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const uploadTarget = useRef<Contract | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const showResult = (response: any) => {
    setContracts(response?.data?.data?.contracts || []);
  };

  const load = async () => {
    try {
      setLoading(true);
      setLoadError('');
      showResult(await contractsAPI.forSupplier(supplierId));
    } catch (error: any) {
      setLoadError(error?.response?.data?.message || 'Could not load the contracts');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId]);

  const fetchDocument = (contract: Contract) => () => contractsAPI.document(supplierId, contract._id);
  const toastError = (message: string) => showToast(message, 'error');

  const chooseDocument = (contract: Contract) => {
    uploadTarget.current = contract;
    fileInput.current?.click();
  };

  const uploadDocument = async (file?: File | null) => {
    const contract = uploadTarget.current;
    if (!file || !contract) return;
    const problem = firstError(validateContractDocument({ fileName: file.name, fileSize: file.size }));
    if (problem) {
      showToast(problem, 'error');
      return;
    }
    try {
      setUploadingId(contract._id);
      const fileData = await readFileAsDataUrl(file);
      showResult(await contractsAPI.replaceDocument(supplierId, contract._id, { fileName: file.name, fileData, mimeType: file.type || undefined }));
      showToast(contract.hasDocument ? 'Document replaced' : 'Document attached', 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || 'Could not upload the document', 'error');
    } finally {
      setUploadingId(null);
      uploadTarget.current = null;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-gray-900">Contracts</h3>
          <p className="text-sm text-gray-500">Agreements held with this supplier and their signed copies. An expired contract does not stop the supplier being used; procurement is warned before it ends.</p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-sm font-medium text-white hover:bg-primary-dark"
          >
            <Plus className="h-4 w-4" />
            Add contract
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading contracts…
        </div>
      ) : loadError ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button type="button" className="underline" onClick={load}>Try again</button>
        </p>
      ) : contracts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-200 p-4 text-sm text-gray-500">
          No contracts recorded for this supplier yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {contracts.map((contract) => {
            const terminated = contract.state === 'terminated';
            return (
              <li key={contract._id} className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileSignature className="h-4 w-4 text-gray-400 shrink-0" />
                      <p className="font-medium text-gray-900">{contract.title}</p>
                      {contract.reference && <span className="text-xs text-gray-500">{contract.reference}</span>}
                      <ContractStateBadge state={contract.state} />
                    </div>
                    <p className="mt-1 text-sm text-gray-600">
                      {contractTypeLabel(contract.type)} · {contractPeriod(contract)} · <span className={contract.state === 'expiring' || contract.state === 'expired' ? 'font-medium text-gray-900' : ''}>{contractTiming(contract)}</span>
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      {!terminated && (
                        <button type="button" onClick={() => setEditing(contract)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50">
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => chooseDocument(contract)}
                        disabled={uploadingId === contract._id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        {uploadingId === contract._id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        {contract.hasDocument ? 'Replace document' : 'Attach document'}
                      </button>
                      {!terminated && (
                        <button type="button" onClick={() => setTerminating(contract)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50">
                          <Ban className="h-3.5 w-3.5" /> Terminate
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <ContractFact label="Value">{contractValue(contract)}</ContractFact>
                  <ContractFact label="Payment terms">{contract.paymentTerms}</ContractFact>
                  <ContractFact label="Warning period">{contract.endDate ? `${contract.noticeDays} days before the end` : ''}</ContractFact>
                  <ContractFact label="Added">
                    {[formatDay(contract.createdAt), contract.createdBy].filter(Boolean).join(' by ')}
                  </ContractFact>
                </dl>

                {contract.notes && (
                  <p className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
                    <span className="text-xs font-medium text-gray-500">Internal notes · </span>
                    {contract.notes}
                  </p>
                )}

                {contract.termination && (
                  <p className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
                    <span className="text-xs font-medium text-gray-500">
                      Terminated {formatDay(contract.termination.at)}{contract.termination.by ? ` by ${contract.termination.by}` : ''} ·{' '}
                    </span>
                    {contract.termination.reason}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  {contract.document ? (
                    <>
                      <span className="text-gray-600">
                        Signed copy: <span className="text-gray-900">{contract.document.name}</span>
                        {contract.document.size ? <span className="text-gray-400"> · {fileSizeText(contract.document.size)}</span> : null}
                      </span>
                      <button type="button" onClick={() => openContractDocument(fetchDocument(contract), toastError)} className="inline-flex items-center gap-1 text-primary hover:underline">
                        <Eye className="h-4 w-4" /> View
                      </button>
                      <button type="button" onClick={() => downloadContractDocument(fetchDocument(contract), contract.document!.name, toastError)} className="inline-flex items-center gap-1 text-primary hover:underline">
                        <Download className="h-4 w-4" /> Download
                      </button>
                    </>
                  ) : (
                    <span className="text-gray-500">No signed copy attached.</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          uploadDocument(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      <ContractFormModal
        isOpen={adding || !!editing}
        contract={editing}
        supplierName={supplierName}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        onSave={async (body) => {
          const response = editing
            ? await contractsAPI.update(supplierId, editing._id, body)
            : await contractsAPI.create(supplierId, body);
          showResult(response);
          showToast(editing ? 'Contract updated' : 'Contract added', 'success');
          setAdding(false);
          setEditing(null);
        }}
      />

      <TerminateContractModal
        isOpen={!!terminating}
        contract={terminating}
        onClose={() => setTerminating(null)}
        onTerminate={async (body) => {
          if (!terminating) return;
          showResult(await contractsAPI.terminate(supplierId, terminating._id, body));
          showToast('Contract terminated', 'success');
          setTerminating(null);
        }}
      />
    </div>
  );
}
