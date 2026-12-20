import type { DashboardSnapshot } from '../types/vendtrack.ts';

type Cell = string | number;
interface ReportTable {
  title: string;
  columns: string[];
  rows: Cell[][];
  rightAlignFrom?: number; // columns at/after this index are numeric
}

const php = (n: number) =>
  `PHP ${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildReportTable(type: string, d: DashboardSnapshot): ReportTable {
  switch (type) {
    case 'sales-per-machine':
      return {
        title: 'Sales per Machine',
        columns: ['Serial', 'Site', 'Status', 'Transactions', 'Units Sold', 'Revenue'],
        rows: d.reports.salesPerMachine.map((r) => [r.serial_no, r.site_name, r.machine_status, r.transactions, r.units_sold, php(r.revenue)]),
        rightAlignFrom: 3,
      };
    case 'sales-per-product':
      return {
        title: 'Sales per Product',
        columns: ['SKU', 'Product', 'Category', 'Units Sold', 'Revenue', 'Gross Margin'],
        rows: d.reports.salesPerProduct.map((r) => [r.sku, r.product_name, r.category_name, r.units_sold, php(r.revenue), php(r.margin_estimate)]),
        rightAlignFrom: 3,
      };
    case 'low-stock':
      return {
        title: 'Low-Stock Slots',
        columns: ['Serial', 'Site', 'Slot', 'Product', 'Qty', 'Capacity', 'Fill'],
        rows: d.reports.lowStockSlots.map((r) => [r.serial_no, r.site_name, r.slot_no, r.product_name, r.quantity, r.max_capacity, `${r.fill_pct}%`]),
        rightAlignFrom: 4,
      };
    case 'repair-costs':
      return {
        title: 'Repair Cost Ledger',
        columns: ['Serial', 'Site', 'Open', 'Resolved', 'Total Repair Cost'],
        rows: d.reports.repairCostPerMachine.map((r) => [r.serial_no, r.site_name, r.open_tickets, r.resolved_tickets, php(r.total_repair_cost)]),
        rightAlignFrom: 2,
      };
    case 'sales-ledger': {
      const mMap = new Map(d.machines.map((m) => [m.machine_id, m]));
      const lMap = new Map(d.locations.map((l) => [l.location_id, l]));
      const pMap = new Map(d.products.map((p) => [p.product_id, p]));
      const sMap = new Map(d.sales.map((s) => [s.sale_id, s]));
      return {
        title: 'Sales Ledger',
        columns: ['Sale #', 'Date / Time', 'Machine', 'Site', 'Payment', 'Product', 'Qty', 'Unit Price', 'Line Total'],
        rows: [...d.sale_items]
          .sort((a, b) => b.sale_id - a.sale_id)
          .map((i) => {
            const s = sMap.get(i.sale_id);
            const m = s ? mMap.get(s.machine_id) : undefined;
            const l = m ? lMap.get(m.location_id) : undefined;
            return [
              i.sale_id,
              (s?.sale_datetime ?? '').replace('T', ' '),
              m?.serial_no ?? '',
              l?.site_name ?? '',
              s?.payment_method ?? '',
              pMap.get(i.product_id)?.product_name ?? '',
              i.quantity,
              php(i.unit_price_at_sale),
              php(i.quantity * i.unit_price_at_sale),
            ];
          }),
        rightAlignFrom: 6,
      };
    }
    default:
      throw new Error(`No printable report for "${type}".`);
  }
}

const esc = (v: Cell) =>
  String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Opens a print-ready page; in the print dialog choose "Save as PDF" or a printer. */
export function printReport(type: string, data: DashboardSnapshot): void {
  const t = buildReportTable(type, data);
  const start = t.rightAlignFrom ?? t.columns.length;
  const head = t.columns
    .map((c, i) => `<th class="${i >= start ? 'r' : ''}">${esc(c)}</th>`)
    .join('');
  const body = t.rows
    .map((r) => `<tr>${r.map((c, i) => `<td class="${i >= start ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`)
    .join('');
  const generated = new Date().toLocaleString('en-PH');

  const w = window.open('', '_blank');
  if (!w) throw new Error('Pop-up blocked. Allow pop-ups for this site to print or save as PDF.');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>VendTrack - ${esc(t.title)}</title>
<style>
  @page { size: A4 landscape; margin: 14mm; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #0f172a; font-size: 11px; }
  h1 { font-size: 18px; margin: 0; } .sub { color: #64748b; margin: 2px 0 14px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #0F4D42; color: #fff; text-align: left; padding: 6px 8px; font-size: 10px; }
  td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; }
  tr:nth-child(even) td { background: #f8fafc; }
  thead { display: table-header-group; } tr { page-break-inside: avoid; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .foot { margin-top: 10px; color: #64748b; }
</style></head><body>
<h1>VendTrack: ${esc(t.title)}</h1>
<div class="sub">Generated ${esc(generated)} · ${t.rows.length} row${t.rows.length === 1 ? '' : 's'}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${t.columns.length}">No data.</td></tr>`}</tbody></table>
<div class="foot">VendTrack Fleet Operations</div>
<script>window.onload = function () { setTimeout(function () { window.print(); }, 150); };</script>
</body></html>`);
  w.document.close();
}
