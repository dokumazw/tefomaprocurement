import { Info } from 'lucide-react';
import { lineHasSpecification } from '@fossil/shared';

/**
 * A word before submitting, on the request form's review step, when some
 * lines say nothing beyond their name. It does not stop the submission:
 * specification stays optional, and the requester will be asked for it on
 * the requisition if it is needed.
 */
export default function SpecMissingNote({ items }: { items: any[] }) {
  const bare = (items || []).filter((item: any) => String(item?.description || '').trim() && !lineHasSpecification(item));
  if (bare.length === 0) return null;

  const names = bare.map((item: any) => `"${String(item.description).trim()}"`);
  const listed = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;

  return (
    <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
      <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
      <p>
        {bare.length === 1 ? 'One item has' : `${bare.length} items have`} no specification, equipment details or photo:{' '}
        {listed}. A supplier may need the size, model or part number to quote. You can still submit; you will be
        asked for the detail on the requisition if it is needed.
      </p>
    </div>
  );
}
