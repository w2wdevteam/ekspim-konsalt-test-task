// FIFO: чистая функция без базы, чтобы её можно было проверить тестами отдельно.
//
// receipts: [{ id, date, qty, unit_cost }]   партии одного товара
// sales:    [{ id, date, qty }]              продажи того же товара
//
// Продажа списывает самые старые партии. Партия, которая пришла позже даты продажи, для неё недоступна:
// если товара на дату продажи не хватило, остаток продажи остаётся "без себестоимости" (shortages),
// и это видно в отчёте, а не прячется за чужой партией.
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id);

export function allocateFifo(receipts, sales) {
  const lots = [...receipts].sort(byDate).map((r) => ({ ...r, left: r.qty }));
  const allocations = [];
  const shortages = [];

  for (const sale of [...sales].sort(byDate)) {
    let need = sale.qty;
    for (const lot of lots) {
      if (need === 0) break;
      if (lot.date > sale.date) break; // партии отсортированы, дальше только более поздние
      if (lot.left === 0) continue;
      const take = Math.min(lot.left, need);
      lot.left -= take;
      need -= take;
      allocations.push({ sale_id: sale.id, receipt_id: lot.id, qty: take, unit_cost: lot.unit_cost });
    }
    if (need > 0) shortages.push({ sale_id: sale.id, qty: need });
  }

  return {
    allocations,
    shortages,
    remaining: lots.map((l) => ({ receipt_id: l.id, qty: l.left, unit_cost: l.unit_cost })),
  };
}
