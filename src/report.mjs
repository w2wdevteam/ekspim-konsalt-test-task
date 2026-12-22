import { readFileSync } from "node:fs";

const reportSql = readFileSync(new URL("../db/report.sql", import.meta.url), "utf8");

// Всё, что нужно экрану, за период [from, to]. Суммы в копейках.
// Остатки считаются на конец периода: партии, пришедшие до to, минус списания продажами до to.
export function getData(db, from = "0000-01-01", to = "9999-12-31") {
  const p = { from, to };
  const rows = db.prepare(reportSql).all(p);

  const totals = { qty: 0, revenue: 0, cogs: 0, commission: 0, logistics: 0, ads: 0, other: 0, profit: 0, uncovered_qty: 0 };
  for (const r of rows) for (const k of Object.keys(totals)) totals[k] += r[k];
  totals.expenses = totals.commission + totals.logistics + totals.ads + totals.other;
  totals.margin = totals.revenue ? totals.profit / totals.revenue : null;

  const sales = db.prepare(`
    SELECT s.id, s.date, s.product_id, p.name AS product, s.marketplace_id, m.name AS marketplace,
           s.qty, s.unit_price, s.qty * s.unit_price AS revenue
    FROM sales s JOIN products p ON p.id = s.product_id JOIN marketplaces m ON m.id = s.marketplace_id
    WHERE s.date BETWEEN :from AND :to
    ORDER BY s.date, s.id`).all(p);
  const lotsOf = db.prepare(`
    SELECT a.receipt_id, r.date AS receipt_date, a.qty, a.unit_cost
    FROM fifo_allocations a JOIN receipts r ON r.id = a.receipt_id
    WHERE a.sale_id = ? ORDER BY r.date, r.id`);
  const expOf = db.prepare("SELECT type, SUM(amount) AS amount FROM expenses WHERE sale_id = ? GROUP BY type");
  for (const s of sales) {
    s.lots = lotsOf.all(s.id);
    s.cogs = s.lots.reduce((n, l) => n + l.qty * l.unit_cost, 0);
    s.uncovered_qty = s.qty - s.lots.reduce((n, l) => n + l.qty, 0);
    Object.assign(s, { commission: 0, logistics: 0, ads: 0, other: 0 });
    for (const e of expOf.all(s.id)) s[e.type] = e.amount;
    s.expenses = s.commission + s.logistics + s.ads + s.other;
    s.profit = s.revenue - s.cogs - s.expenses;
  }

  const lots = db.prepare(`
    SELECT r.id, r.date, r.product_id, p.name AS product, r.qty, r.unit_cost,
           r.qty - COALESCE((SELECT SUM(a.qty) FROM fifo_allocations a JOIN sales s ON s.id = a.sale_id
                             WHERE a.receipt_id = r.id AND s.date <= :to), 0) AS left
    FROM receipts r JOIN products p ON p.id = r.product_id
    WHERE r.date <= :to
    ORDER BY r.date, r.id`).all({ to });
  const stock = lots.filter((l) => l.left > 0);
  totals.stock_qty = stock.reduce((n, l) => n + l.left, 0);
  totals.stock_value = stock.reduce((n, l) => n + l.left * l.unit_cost, 0);

  return {
    period: { from, to },
    totals,
    rows,
    sales,
    receipts: lots.filter((l) => l.date >= from),
    stock,
    products: db.prepare("SELECT id, sku, name FROM products ORDER BY name").all(),
    marketplaces: db.prepare("SELECT id, code, name FROM marketplaces ORDER BY id").all(),
  };
}
