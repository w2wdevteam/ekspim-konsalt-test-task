import test from "node:test";
import assert from "node:assert/strict";
import { allocateFifo } from "../src/fifo.mjs";
import { openDb, addReceipt, addSale } from "../src/db.mjs";
import { getData } from "../src/report.mjs";

const rub = (kop) => kop / 100;

test("FIFO: продажа списывает сначала старую партию, потом следующую", () => {
  const receipts = [
    { id: 1, date: "2026-12-01", qty: 1, unit_cost: 800 },
    { id: 2, date: "2026-12-03", qty: 3, unit_cost: 1000 },
  ];
  const sales = [
    { id: 1, date: "2026-12-05", qty: 2 },
    { id: 2, date: "2026-12-06", qty: 1 },
  ];
  const { allocations, shortages, remaining } = allocateFifo(receipts, sales);
  const cost = (saleId) => allocations.filter((a) => a.sale_id === saleId).reduce((n, a) => n + a.qty * a.unit_cost, 0);
  assert.equal(cost(1), 1800); // 1 x 800 + 1 x 1000
  assert.equal(cost(2), 1000);
  assert.deepEqual(shortages, []);
  assert.deepEqual(remaining.map((r) => r.qty), [0, 1]);
});

test("FIFO: партия, пришедшая после продажи, эту продажу не закрывает", () => {
  const { allocations, shortages } = allocateFifo(
    [{ id: 1, date: "2026-12-10", qty: 5, unit_cost: 500 }],
    [{ id: 1, date: "2026-12-05", qty: 2 }],
  );
  assert.deepEqual(allocations, []);
  assert.deepEqual(shortages, [{ sale_id: 1, qty: 2 }]);
});

test("Отчёт на тестовых данных задания сходится с ручным расчётом", () => {
  const { totals, rows } = getData(openDb());
  assert.equal(rub(totals.revenue), 6900);
  assert.equal(rub(totals.cogs), 4000);      // A: 1800 + 1000, Б: 1200
  assert.equal(rub(totals.expenses), 1290);
  assert.equal(rub(totals.profit), 1610);
  assert.equal(rub(totals.stock_value), 2800); // A: 1 x 1000, Б: 3 x 600
  const ozonA = rows.find((r) => r.product === "Товар А" && r.marketplace === "Ozon");
  assert.equal(rub(ozonA.profit), 650);
});

test("Поступление задним числом пересчитывает себестоимость уже проведённых продаж", () => {
  const db = openDb();
  const a = db.prepare("SELECT id FROM products WHERE sku = 'A'").get().id;
  addReceipt(db, { product_id: a, date: "2026-11-20", qty: 2, unit_cost: 500 });
  const { totals, sales } = getData(db);
  // Теперь Ozon 05.12 берёт 2 x 500, WB 06.12 берёт 1 x 800
  assert.equal(rub(sales.find((s) => s.date === "2026-12-05").cogs), 1000);
  assert.equal(rub(sales.find((s) => s.date === "2026-12-06").cogs), 800);
  assert.equal(rub(totals.stock_value), 3000 + 1800);
});

test("Фильтр по периоду и продажа сверх остатка", () => {
  const db = openDb();
  const one = getData(db, "2026-12-06", "2026-12-06");
  assert.equal(rub(one.totals.revenue), 1500);
  assert.equal(rub(one.totals.stock_value), 1000 + 3000); // на 06.12 Товар Б ещё не продавался

  const b = db.prepare("SELECT id FROM products WHERE sku = 'B'").get().id;
  const ozon = db.prepare("SELECT id FROM marketplaces WHERE code = 'ozon'").get().id;
  addSale(db, { product_id: b, marketplace_id: ozon, date: "2026-12-08", qty: 5, unit_price: 1200 });
  const all = getData(db);
  assert.equal(all.totals.uncovered_qty, 2); // на складе было 3, продали 5
  assert.equal(all.totals.stock_qty, 1);     // остался только Товар А
});
