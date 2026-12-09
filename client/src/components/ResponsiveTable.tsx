import React, { useLayoutEffect, useRef } from 'react';

/**
 * The scrolling box a list table sits in. On a phone (below the `sm`
 * breakpoint) the table is shown as one card per row instead, each cell
 * labelled with its column heading, so a queue reads top to bottom without
 * scrolling sideways. From `sm` up it is the ordinary table in an
 * `overflow-x-auto` box, exactly as before.
 *
 * The labels come from the table's own `<th>` text (or a `data-label` a cell
 * already carries), refreshed whenever the rows change, so a page only swaps
 * its `<div className="overflow-x-auto">` for this. A cell whose heading is
 * empty (an actions column) is shown without a label, its contents to the right.
 * A row's cells spanning the whole table (an empty-state or a detail row) are
 * shown as plain blocks.
 */
export default function ResponsiveTable({
  children,
  className = ''
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;

    const label = () => {
      box.querySelectorAll('table').forEach((table) => {
        // Only this table's own head and rows, not those of a table nested in a cell.
        const head = table.tHead?.rows[table.tHead.rows.length - 1];
        if (!head) return;
        const headings: string[] = [];
        Array.from(head.cells).forEach((th) => {
          const text = (th.getAttribute('data-label') ?? th.textContent ?? '').replace(/\s+/g, ' ').trim();
          for (let i = 0; i < (th.colSpan || 1); i += 1) headings.push(text);
        });
        Array.from(table.tBodies).forEach((body) => {
          Array.from(body.rows).forEach((row) => {
            let column = 0;
            Array.from(row.cells).forEach((cell) => {
              const span = cell.colSpan || 1;
              if (span >= headings.length && headings.length > 1) {
                cell.setAttribute('data-stack', 'full');
              } else if (!cell.hasAttribute('data-label-own')) {
                const own = cell.getAttribute('data-label');
                if (own === null || cell.hasAttribute('data-label-auto')) {
                  cell.setAttribute('data-label', headings[column] || '');
                  cell.setAttribute('data-label-auto', '');
                } else {
                  cell.setAttribute('data-label-own', '');
                }
              }
              column += span;
            });
          });
        });
      });
    };

    label();
    // Rows arrive after a fetch and change with filters and pages.
    const observer = new MutationObserver(() => label());
    observer.observe(box, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className={`table-stack overflow-x-auto ${className}`}>
      {children}
    </div>
  );
}
