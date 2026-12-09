import React, { useEffect, useState } from 'react';
import { Download, Eye, FileSignature, Loader2 } from 'lucide-react';
import { useToast } from '../Toast';
import { contractsAPI } from '../../services/contracts.service';
import {
  ContractFact,
  ContractStateBadge,
  contractPeriod,
  contractTiming,
  contractTypeLabel,
  contractValue,
  downloadContractDocument,
  openContractDocument,
  type Contract
} from './contractUi';

/**
 * The supplier's own contracts with us, read only, on their profile page.
 * Procurement's internal notes are never sent here.
 */
export default function MyContracts() {
  const { showToast } = useToast();
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await contractsAPI.mine();
        if (!cancelled) setContracts(response.data?.data?.contracts || []);
      } catch (err: any) {
        if (!cancelled) setError(err?.response?.data?.message || 'Could not load your contracts');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toastError = (message: string) => showToast(message, 'error');

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2 bg-primary/10 rounded-xl">
          <FileSignature className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Contracts</h2>
          <p className="text-sm text-gray-500">Contracts we hold with you. Contact procurement about any change.</p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : contracts.length === 0 ? (
        <p className="text-sm text-gray-500">No contracts are recorded with you yet.</p>
      ) : (
        <ul className="space-y-3">
          {contracts.map((contract) => {
            const fetchFile = () => contractsAPI.myDocument(contract._id);
            return (
              <li key={contract._id} className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-gray-900">{contract.title}</p>
                  {contract.reference && <span className="text-xs text-gray-500">{contract.reference}</span>}
                  <ContractStateBadge state={contract.state} />
                </div>
                <p className="mt-1 text-sm text-gray-600">
                  {contractTypeLabel(contract.type)} · {contractPeriod(contract)} · {contractTiming(contract)}
                </p>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                  <ContractFact label="Value">{contractValue(contract)}</ContractFact>
                  <ContractFact label="Payment terms">{contract.paymentTerms}</ContractFact>
                </dl>
                {contract.document && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-gray-600">Signed copy: <span className="text-gray-900">{contract.document.name}</span></span>
                    <button type="button" onClick={() => openContractDocument(fetchFile, toastError)} className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Eye className="h-4 w-4" /> View
                    </button>
                    <button type="button" onClick={() => downloadContractDocument(fetchFile, contract.document!.name, toastError)} className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Download className="h-4 w-4" /> Download
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
