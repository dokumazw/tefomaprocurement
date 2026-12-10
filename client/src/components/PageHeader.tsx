import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

type PageHeaderProps = {
  title: string;
  /** Shown on the title's line, just after it, such as a status pill. */
  titleAddon?: React.ReactNode;
  subtitle?: string;
  actions?: React.ReactNode;
  backTo?: string;
  backLabel?: string;
  onBack?: () => void;
  /** Space below the header; pages whose controls sit right under it pass a smaller one. */
  bottomSpacing?: string;
};

export default function PageHeader({
  title,
  titleAddon,
  subtitle,
  actions,
  backTo,
  backLabel = 'Back',
  onBack,
  bottomSpacing = 'mb-8'
}: PageHeaderProps) {
  const navigate = useNavigate();

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else if (backTo) {
      navigate(backTo);
    }
  };

  return (
    <>
      {(backTo || onBack) && (
        <button
          type="button"
          onClick={handleBack}
          className="flex items-center gap-2 text-gray-500 hover:text-gray-700 mb-4 max-sm:mb-2 max-sm:py-2 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </button>
      )}
      <div className={`${bottomSpacing} flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          {titleAddon ? (
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
              {titleAddon}
            </div>
          ) : (
            <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          )}
          {subtitle ? <p className="text-gray-500 mt-1">{subtitle}</p> : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-3 shrink-0">{actions}</div>
        ) : null}
      </div>
    </>
  );
}

export function PageStatCard({
  label,
  value,
  valueClassName = ''
}: {
  label: string;
  value: React.ReactNode;
  valueClassName?: string;
}) {
  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <p className="text-sm font-medium text-gray-500">{label}</p>
      <p className={`text-3xl font-bold text-gray-900 mt-2 ${valueClassName}`}>{value}</p>
    </div>
  );
}
