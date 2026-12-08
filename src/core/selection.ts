import { rowKey, type PageDef } from './pages';
import type { CoreTaxRow } from './types';

/**
 * Reading the user's table selection from the portal's PrimeNG DOM.
 *
 * This is the most fragile part of the extension: it depends on markup the
 * portal can change at any time. Two defences compared with the old code:
 *   1. Several selectors for "row is selected" (PrimeNG changed its class
 *      names between major versions).
 *   2. The key column index is only a hint. If that cell does not contain a
 *      known document number, every cell in the row is checked, so a column
 *      added or reordered by DJP does not break selection.
 */

const SELECTED_ROW_SELECTORS = [
  'tr[aria-selected="true"]',
  'tr.p-highlight',
  'tr.p-datatable-row-selected',
];

const CHECKED_BOX_SELECTORS = [
  '.p-checkbox-box.p-highlight',
  '.p-checkbox-checked',
  '.p-checkbox.p-highlight',
  'input[type="checkbox"]:checked',
  '[role="checkbox"][aria-checked="true"]',
];

function isSelectedRow(row: HTMLTableRowElement): boolean {
  if (SELECTED_ROW_SELECTORS.some((s) => row.matches(s))) return true;
  const firstCell = row.querySelector(':scope > td');
  return !!firstCell && CHECKED_BOX_SELECTORS.some((s) => firstCell.querySelector(s));
}

function normalise(text: string | null | undefined): string {
  return (text ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

/** Text of the cell itself plus its own text nodes only (ignores badges/icons). */
function cellTexts(cell: Element): string[] {
  const own = [...cell.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent)
    .join(' ');
  return [normalise(own), normalise(cell.textContent)].filter(Boolean);
}

export function getSelectedTableRows(root: ParentNode = document): HTMLTableRowElement[] {
  return [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')].filter(isSelectedRow);
}

/**
 * Map selected table rows back to the captured API records.
 * Returns records in table order, without duplicates.
 */
export function matchSelectedRows(
  page: PageDef,
  records: CoreTaxRow[],
  tableRows: HTMLTableRowElement[],
): CoreTaxRow[] {
  const byKey = new Map<string, CoreTaxRow>();
  for (const record of records) {
    const key = rowKey(page, record);
    if (key && !byKey.has(key)) byKey.set(key, record);
  }

  const result: CoreTaxRow[] = [];
  const picked = new Set<CoreTaxRow>();
  for (const tr of tableRows) {
    const cells = [...tr.querySelectorAll(':scope > td')];
    const hinted = cells[page.keyColumnIndex];
    const ordered = hinted ? [hinted, ...cells.filter((c) => c !== hinted)] : cells;

    for (const cell of ordered) {
      const match = cellTexts(cell)
        .map((t) => byKey.get(t))
        .find((r): r is CoreTaxRow => !!r);
      if (match) {
        if (!picked.has(match)) {
          picked.add(match);
          result.push(match);
        }
        break;
      }
    }
  }
  return result;
}
