import React, { useEffect, useState } from 'react';
import { financeAPI } from '../lib/api';
import { formatCurrency } from '../lib/constants';
import { getCurrentSbuCurrency } from '../lib/sbu';
import { useToast } from '../components/Toast';
import PageHeader from '../components/PageHeader';
import Pagination from '../components/Pagination';
import TableSkeleton from '../components/TableSkeleton';
import { DEFAULT_PAGE_SIZE, emptyPagination, parsePagination } from '../lib/pagination';
import { Loader2, Calendar } from 'lucide-react';
import { CreditDueNote, paymentCreditDueDate } from '../components/PaymentBasisFields';
import ResponsiveTable from '../components/ResponsiveTable';

function nextPaymentRun(): { date: Date; label: string; daysAway: number } {
  const now = new Date();
  const day = now.getDay(); // 0=Sun,1=Mon,2=Tue,3=Wed,4=Thu,5=Fri,6=Sat
  const candidates = [2, 4]; // Tuesday=2, Thursday=4
  let daysUntil = candidates.map(d => (d - day + 7) % 7 || 7).sort((a, b) => a - b)[0];
  const date = new Date(now);
  date.setDate(now.getDate() + daysUntil);
  const label = daysUntil === 1 ? 'Tomorrow' : daysUntil === 0 ? 'Today' : date.toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'short' });
  return { date, label, daysAway: daysUntil };
}

export default function Payments() {
  const { showToast } = useToast();
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState(emptyPagination());

  useEffect(() => {
    fetchPayments();
  }, [page, limit]);

  const fetchPayments = async () => {
    try {
      setLoading(true);
      const res = await financeAPI.getPayments({ page, limit });
      setPayments(res.data.data);
      setPagination(parsePagination(res.data.pagination));
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load payments', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6">
      <PageHeader title="Payments" />

      {(() => {
        const { label, daysAway } = nextPaymentRun();
        const cls = daysAway <= 1 ? 'bg-green-50 border-green-200 text-green-800' : 'bg-blue-50 border-blue-200 text-blue-800';
        return (
          <div className={`flex items-center gap-3 px-4 py-3 rounded-xl border mb-6 text-sm ${cls}`}>
            <Calendar className="h-4 w-4 flex-shrink-0" />
            <span>Next payment run: <strong>{label}</strong> — payments are processed on Tuesdays and Thursdays only (§ procedure).</span>
          </div>
        );
      })()}

      <ResponsiveTable>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Payment #</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Supplier</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Amount</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Date</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={5} />
          ) : payments.length === 0 ? (
            <tbody><tr><td colSpan={5} className="text-center py-12 text-gray-500">No payments recorded yet. Record payment from an approved invoice.</td></tr></tbody>
          ) : (
            <tbody>
              {payments.map((p) => (
                <tr key={p._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className="py-2 px-3 border-b border-gray-100 font-medium">{p.paymentNumber}</td>
                  <td className="py-2 px-3 border-b border-gray-100">{p.supplier?.companyName}</td>
                  <td className="py-2 px-3 border-b border-gray-100">{formatCurrency(p.amount, p.currency || p.invoice?.currency || getCurrentSbuCurrency())}</td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    {new Date(p.paymentDate).toLocaleDateString()}
                    {/* For credit invoices: when it fell due, and whether it was paid late. */}
                    <CreditDueNote
                      dueDate={paymentCreditDueDate(p)}
                      paidOn={p.status === 'completed' ? p.paymentDate : null}
                      settled={p.status === 'cancelled'}
                      className="block text-xs"
                    />
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100 capitalize">{p.status}</td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
        {!loading && <Pagination
          page={page}
          pages={pagination.pages}
          total={pagination.total}
          onPageChange={setPage}
          pageSize={limit}
          onPageSizeChange={(s) => { setLimit(s); setPage(1); }}
          itemLabel="payments"
        />}
      </ResponsiveTable>
    </div>
  );
}
