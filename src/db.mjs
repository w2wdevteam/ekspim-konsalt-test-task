import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { allocateFifo } from "./fifo.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const kop = (rub) => Math.round(Number(rub) * 100);

export function openDb(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("../db/schema.sql"));
  if (!db.prepare("SELECT 1 FROM marketplaces LIMIT 1").get()) seed(db);
  return db;
}

function tx(db, fn) {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function seed(db) {
  const data = JSON.parse(read("../data/seed.json"));
  tx(db, () => {
    for (const t of ["fifo_allocations", "expenses", "returns", "sales", "receipts", "product_listings", "products", "marketplaces"])
      db.exec(`DELETE FROM ${t}`);
    for (const m of data.marketplaces) db.prepare("INSERT INTO marketplaces (code, name) VALUES (?, ?)").run(m.code, m.name);
    for (const p of data.products) {
      const id = Number(db.prepare("INSERT INTO products (sku, name) VALUES (?, ?)").run(p.sku, p.name).lastInsertRowid);
      for (const [code, ext] of Object.entries(p.listings ?? {}))
        db.prepare("INSERT INTO product_listings (product_id, marketplace_id, external_id) VALUES (?, (SELECT id FROM marketplaces WHERE code = ?), ?)").run(id, code, ext);
    }
    const pid = (sku) => db.prepare("SELECT id FROM products WHERE sku = ?").get(sku).id;
    const mid = (code) => db.prepare("SELECT id FROM marketplaces WHERE code = ?").get(code).id;
    for (const r of data.receipts) insertReceipt(db, { product_id: pid(r.sku), date: r.date, qty: r.qty, unit_cost: r.unit_cost });
    for (const s of data.sales) insertSale(db, { ...s, product_id: pid(s.sku), marketplace_id: mid(s.marketplace) });
    recalcFifo(db);
  });
}

// Товар можно указать по id или по названию; новое название заводит новый товар.
export function resolveProduct(db, { product_id, product_name }) {
  if (product_id) {
    const row = db.prepare("SELECT id FROM products WHERE id = ?").get(Number(product_id));
    if (!row) throw new Error("Товар не найден");
    return row.id;
  }
  const name = String(product_name ?? "").trim();
  if (!name) throw new Error("Укажите товар");
  const found = db.prepare("SELECT id FROM products WHERE name = ?").get(name);
  if (found) return found.id;
  const next = db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS n FROM products").get().n;
  return Number(db.prepare("INSERT INTO products (sku, name) VALUES (?, ?)").run(`SKU-${next}`, name).lastInsertRowid);
}

function insertReceipt(db, r) {
  return Number(db.prepare("INSERT INTO receipts (product_id, date, qty, unit_cost) VALUES (?, ?, ?, ?)")
    .run(r.product_id, r.date, r.qty, kop(r.unit_cost)).lastInsertRowid);
}

function insertSale(db, s) {
  const id = Number(db.prepare("INSERT INTO sales (product_id, marketplace_id, date, qty, unit_price) VALUES (?, ?, ?, ?, ?)")
    .run(s.product_id, s.marketplace_id, s.date, s.qty, kop(s.unit_price)).lastInsertRowid);
  for (const type of ["commission", "logistics", "ads"]) {
    const amount = kop(s[type] || 0);
    if (amount) db.prepare("INSERT INTO expenses (sale_id, product_id, marketplace_id, date, type, amount) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, s.product_id, s.marketplace_id, s.date, type, amount);
  }
  return id;
}

// Любое изменение поступлений или продаж товара = FIFO по этому товару считается заново целиком.
// Так запись задним числом (ранняя партия, исправленная продажа) автоматически сдвигает себестоимость
// всех более поздних продаж. На больших объёмах пересчёт режется "от даты изменения" (см. docs/answers.md).
export function recalcFifo(db, productId) {
  const products = productId ? [{ id: productId }] : db.prepare("SELECT id FROM products").all();
  const ins = db.prepare("INSERT INTO fifo_allocations (sale_id, receipt_id, qty, unit_cost) VALUES (?, ?, ?, ?)");
  for (const { id } of products) {
    db.prepare("DELETE FROM fifo_allocations WHERE sale_id IN (SELECT id FROM sales WHERE product_id = ?)").run(id);
    const receipts = db.prepare("SELECT id, date, qty, unit_cost FROM receipts WHERE product_id = ?").all(id);
    const sales = db.prepare("SELECT id, date, qty FROM sales WHERE product_id = ?").all(id);
    for (const a of allocateFifo(receipts, sales).allocations) ins.run(a.sale_id, a.receipt_id, a.qty, a.unit_cost);
  }
}

function check(input, priceField) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? "")) || Number.isNaN(Date.parse(input.date))) throw new Error("Дата в формате ГГГГ-ММ-ДД");
  const qty = Number(input.qty);
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("Количество: целое число больше нуля");
  const price = Number(input[priceField]);
  if (!Number.isFinite(price) || price < 0) throw new Error("Цена: число не меньше нуля");
  return { qty, price };
}

export function addReceipt(db, input) {
  const { qty, price } = check(input, "unit_cost");
  return tx(db, () => {
    const product_id = resolveProduct(db, input);
    const id = insertReceipt(db, { product_id, date: input.date, qty, unit_cost: price });
    recalcFifo(db, product_id);
    return id;
  });
}

export function addSale(db, input) {
  const { qty, price } = check(input, "unit_price");
  for (const f of ["commission", "logistics", "ads"]) {
    const v = Number(input[f] || 0);
    if (!Number.isFinite(v) || v < 0) throw new Error("Расходы: число не меньше нуля");
  }
  return tx(db, () => {
    const product_id = resolveProduct(db, input);
    const m = db.prepare("SELECT id FROM marketplaces WHERE id = ?").get(Number(input.marketplace_id));
    if (!m) throw new Error("Укажите площадку");
    const id = insertSale(db, { ...input, product_id, marketplace_id: m.id, qty, unit_price: price });
    recalcFifo(db, product_id);
    return id;
  });
}
