import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { procurementAPI } from '../lib/api';
import PageHeader from '../components/PageHeader';
import TableSkeleton from '../components/TableSkeleton';
import { CheckCircle, Clock, Layers, FileText } from 'lucide-react';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { DeptHodStepPill } from '../components/DeptHodStep';
import WaitingBadge from '../components/WaitingBadge';
import ResponsiveTable from '../components/ResponsiveTable';

/**
 * The Head of Procurement's queue: winning quotations (or split-award lines)
 * that procurement has selected and that wait on their authorization. The
 * authorize control itself lives on the quotation and award pages, so each row
 * links there.
 */
export default function Authorizations() {
  const { showToast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    fetchPending();
  }, []);

  const fetchPending = async () => {
    try {
      setLoading(true);
      const response = await procurementAPI.getPendingAuthorizations();
      if (response.data.success) {
        setItems(response.data.data || []);
      }
    } catch (error: any) {
      console.error('Failed to fetch pending authorizations:', error);
      showToast(error.response?.data?.message || 'Failed to load authorizations', 'error');
    } finally {
      setLoading(false);
    }
  };

  const linkFor = (item: any) =>
    item.kind === 'quotation' ? `/app/quotations/${item.quotationId}` : `/app/rfqs/${item.rfqId}/award`;

  const valueOf = (item: any) => {
    const amount = item.kind === 'quotation' ? item.totalAmount : item.linesTotal;
    if (typeof amount !== 'number') return '—';
    return formatCurrency(amount, item.currency || getCurrentSbuCurrency());
  };

  // Rows the user selected themselves, or still with the requesting department
  // head, cannot be authorized by them yet, so they are not counted as waiting
  // on them. The API works this out per row, as the sidebar badge does.
  const actionable = items.filter((i: any) => i.actionable ?? !i.selectedByMe).length;
  const waitingOnHead = (item: any) =>
    item.kind === 'quotation' ? item.deptHod && !item.deptHod.satisfied : !item.actionable && !item.selectedByMe;

  return (
    <div className="p-8">
      <PageHeader
        title="Authorizations"
        subtitle="Winning quotations selected by procurement and approved by the requesting department head, awaiting your authorization"
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-amber-50 rounded-2xl p-5 border border-amber-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-100 rounded-xl">
              <Clock className="h-6 w-6 text-amber-600" />
            </div>
            <div>
              <p className="text-sm text-amber-600 font-medium">Awaiting You</p>
              <p className="text-2xl font-bold text-amber-700">{actionable}</p>
            </div>
          </div>
        </div>
        <div className="bg-blue-50 rounded-2xl p-5 border border-blue-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-100 rounded-xl">
              <FileText className="h-6 w-6 text-blue-600" />
            </div>
            <div>
              <p className="text-sm text-blue-600 font-medium">Whole Quotations</p>
              <p className="text-2xl font-bold text-blue-700">
                {items.filter((i: any) => i.kind === 'quotation').length}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-purple-50 rounded-2xl p-5 border border-purple-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-purple-100 rounded-xl">
              <Layers className="h-6 w-6 text-purple-600" />
            </div>
            <div>
              <p className="text-sm text-purple-600 font-medium">Split Awards</p>
              <p className="text-2xl font-bold text-purple-700">
                {items.filter((i: any) => i.kind === 'lines').length}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div>
          <ResponsiveTable>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">RFQ</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Award</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Value</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Justification</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Selected</th>
                  <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              {loading ? (
                <TableSkeleton cols={6} />
              ) : items.length === 0 ? (
                <tbody><tr><td colSpan={6} className="text-center py-12">
                  <CheckCircle className="h-12 w-12 text-green-300 mx-auto mb-4" />
                  <p className="text-gray-500 font-medium">Nothing awaiting authorization</p>
                  <p className="text-sm text-gray-400 mt-1">
                    Quotations appear here once procurement selects a winner
                  </p>
                </td></tr></tbody>
              ) : (
              <tbody>
                {items.map((item: any) => (
                  <tr key={`${item.rfqId}-${item.kind}`} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className="font-mono text-sm font-medium text-primary break-all">{item.rfqNumber}</span>
                      <p className="text-sm text-gray-500 truncate max-w-xs">{item.title}</p>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      {item.kind === 'quotation' ? (
                        <>
                          <p className="font-medium text-gray-900">{item.supplierName || 'Unknown supplier'}</p>
                          <p className="text-xs text-gray-500 font-mono">{item.quotationNumber}</p>
                          <div className="mt-1"><DeptHodStepPill step={item.deptHod} /></div>
                        </>
                      ) : (
                        <>
                          <p className="font-medium text-gray-900">
                            {item.lineCount} {item.lineCount === 1 ? 'line' : 'lines'}
                          </p>
                          <p className="text-xs text-gray-500">Split award</p>
                          {item.linesAwaitingDepartmentHead > 0 && (
                            <p className="text-xs text-amber-700">{item.linesAwaitingDepartmentHead} awaiting department head</p>
                          )}
                          {item.linesRejectedByDepartmentHead > 0 && (
                            <p className="text-xs text-red-700">{item.linesRejectedByDepartmentHead} rejected by department head</p>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <span className="font-semibold text-gray-900">{valueOf(item)}</span>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      <p className="text-sm text-gray-600 max-w-xs line-clamp-2">
                        {item.justification || (item.kind === 'lines' ? 'See each line' : '—')}
                      </p>
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100 text-sm text-gray-500">
                      <p className="text-gray-900">{item.selectedBy || '—'}</p>
                      {item.selectedAt && (
                        <p className="text-xs">{new Date(item.selectedAt).toLocaleDateString('en-ZA')}</p>
                      )}
                      <WaitingBadge since={item.waitingSince || item.deptHod?.decidedAt || item.selectedAt} waitingFor={waitingOnHead(item) ? 'department head approval' : 'Head of Procurement authorisation'} className="mt-1 flex w-fit" />
                    </td>
                    <td className="py-2 px-3 border-b border-gray-100">
                      {item.selectedByMe || waitingOnHead(item) ? (
                        // The API refuses self-authorization, and authorization
                        // before the department head approves; say so rather
                        // than send them to a button that will fail.
                        <div className="flex flex-col gap-1">
                          <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-600 w-fit">
                            {item.selectedByMe ? 'You selected this' : 'Not ready: department head'}
                          </span>
                          <Link
                            to={linkFor(item)}
                            className="inline-flex items-center w-fit px-2 py-1 text-xs border border-primary rounded bg-primary text-white font-medium hover:bg-primary-dark transition-colors"
                          >
                            View
                          </Link>
                        </div>
                      ) : (
                        <Link
                          to={linkFor(item)}
                          className="inline-flex items-center px-2 py-1 text-xs border border-primary rounded bg-primary text-white font-medium hover:bg-primary-dark transition-colors whitespace-nowrap"
                        >
                          Review
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              )}
            </table>
          </ResponsiveTable>
      </div>
    </div>
  );
}
