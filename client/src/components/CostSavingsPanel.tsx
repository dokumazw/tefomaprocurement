import { useNavigate } from 'react-router-dom';
import { formatCurrency } from '@fossil/shared';
import { PiggyBank } from 'lucide-react';

export interface SavingsTotals {
  orders: number;
  ordered: number;
  baseline: number;
  saving: number;
  competition: number;
  negotiation: number;
  percent: number;
}

export interface CostSavings {
  currency: string;
  thisMonth: SavingsTotals;
  thisYear: SavingsTotals;
  allTime: SavingsTotals;
  topOrders: Array<{
    id: string;
    poNumber: string;
    supplier: string;
    ordered: number;
    saving: number;
    percent: number;
    date: string;
  }>;
  unconvertedOrders: number;
}

/**
 * Procurement's cost savings: on approved orders, what the suppliers first
 * quoted on each line, on average, less what was ordered. The API works the
 * figures out (services/costSavings.service.ts); this only lays them out.
 */
export default function CostSavingsPanel({ savings }: { savings: CostSavings }) {
  const navigate = useNavigate();
  const money = (amount: number) => formatCurrency(amount, savings.currency);
  const year = savings.thisYear;
  const saved = year.saving >= 0;
  const orderWord = (n: number) => `${n} order${n === 1 ? '' : 's'}`;

  return (
    <section className="mb-8 bg-white rounded-2xl p-6 shadow-sm border border-gray-200" aria-labelledby="cost-savings-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
        <h2 id="cost-savings-title" className="text-lg font-semibold text-gray-900 flex items-center gap-2">
          <PiggyBank className="h-5 w-5 text-primary" aria-hidden="true" />
          Cost savings
        </h2>
        <p className="text-xs text-gray-500">Approved orders, against the suppliers' opening quotes, VAT included</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-2">
          <p className="text-sm font-medium text-gray-500">{saved ? 'Saved this year' : 'Paid above quotes this year'}</p>
          <p className="text-3xl sm:text-5xl font-semibold text-gray-900 mt-1 break-words">{money(Math.abs(year.saving))}</p>
          {year.orders > 0 ? (
            <p className="text-sm text-gray-600 mt-2">
              {Math.abs(year.percent)}% {saved ? 'below' : 'above'} the average opening quote, on {orderWord(year.orders)} worth{' '}
              {money(year.ordered)}
            </p>
          ) : (
            <p className="text-sm text-gray-600 mt-2">No approved orders from quotations yet this year.</p>
          )}

          <dl className="mt-5 divide-y divide-gray-100 border-y border-gray-100 text-sm">
            <div className="flex items-center justify-between py-2">
              <dt className="text-gray-600">Through competition</dt>
              <dd className="font-medium text-gray-900 tabular-nums">{money(year.competition)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-gray-600">Through negotiation</dt>
              <dd className="font-medium text-gray-900 tabular-nums">{money(year.negotiation)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-gray-600">This month</dt>
              <dd className="font-medium text-gray-900 tabular-nums">{money(savings.thisMonth.saving)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-gray-600">All time</dt>
              <dd className="font-medium text-gray-900 tabular-nums">{money(savings.allTime.saving)}</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-3">
          <h3 className="text-sm font-medium text-gray-500 mb-2">Biggest savings this year</h3>
          {savings.topOrders.length === 0 ? (
            <p className="text-sm text-gray-400 py-6">No order has saved money against its quotes yet this year.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm whitespace-nowrap">
                <thead>
                  <tr className="text-left text-xs text-gray-500 border-b border-gray-200">
                    <th className="py-2 pr-3 font-medium">Order</th>
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 pr-3 font-medium text-right">Ordered</th>
                    <th className="py-2 pr-3 font-medium text-right">Saved</th>
                    <th className="py-2 font-medium text-right">Below quotes</th>
                  </tr>
                </thead>
                <tbody>
                  {savings.topOrders.map((order) => (
                    <tr
                      key={order.id}
                      onClick={() => navigate(`/app/purchase-orders/${order.id}`)}
                      className="border-b border-gray-100 last:border-0 hover:bg-gray-50 cursor-pointer"
                    >
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/app/purchase-orders/${order.id}`);
                          }}
                          className="font-medium text-primary hover:underline"
                        >
                          {order.poNumber}
                        </button>
                      </td>
                      <td className="py-2 pr-3 text-gray-700 truncate max-w-[10rem] sm:max-w-[14rem]">{order.supplier}</td>
                      <td className="py-2 pr-3 text-right text-gray-700 tabular-nums">{money(order.ordered)}</td>
                      <td className="py-2 pr-3 text-right font-medium text-gray-900 tabular-nums">{money(order.saving)}</td>
                      <td className="py-2 text-right text-gray-700 tabular-nums">{order.percent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <p className="text-xs text-gray-500 mt-5">
        Each line ordered is compared with the average of the suppliers' first quotes for it. Competition is that average less
        the chosen supplier's first quote; negotiation is what revision rounds took off their price. Rejected quotes and quotes
        in another currency are left out.
        {savings.unconvertedOrders > 0 &&
          ` ${orderWord(savings.unconvertedOrders)} in another currency ${savings.unconvertedOrders === 1 ? 'is' : 'are'} not counted because no exchange rate is recorded for it.`}
      </p>
    </section>
  );
}
