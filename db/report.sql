-- Отчёт "товар x площадка" за период. Этот файл читает сервер (src/report.mjs), это рабочий запрос, не пример.
-- Себестоимость берётся из fifo_allocations (результат FIFO), расходы из expenses по продаже.
WITH s AS (
  SELECT id, product_id, marketplace_id, qty, qty * unit_price AS revenue
  FROM sales
  WHERE date BETWEEN :from AND :to
),
c AS (
  SELECT sale_id, SUM(qty * unit_cost) AS cogs, SUM(qty) AS covered
  FROM fifo_allocations
  GROUP BY sale_id
),
e AS (
  SELECT sale_id,
         SUM(CASE WHEN type = 'commission' THEN amount ELSE 0 END) AS commission,
         SUM(CASE WHEN type = 'logistics'  THEN amount ELSE 0 END) AS logistics,
         SUM(CASE WHEN type = 'ads'        THEN amount ELSE 0 END) AS ads,
         SUM(CASE WHEN type = 'other'      THEN amount ELSE 0 END) AS other
  FROM expenses
  WHERE sale_id IS NOT NULL
  GROUP BY sale_id
)
SELECT p.id   AS product_id,
       p.name AS product,
       m.id   AS marketplace_id,
       m.name AS marketplace,
       SUM(s.qty)                    AS qty,
       SUM(s.revenue)                AS revenue,
       SUM(COALESCE(c.cogs, 0))      AS cogs,
       SUM(COALESCE(e.commission,0)) AS commission,
       SUM(COALESCE(e.logistics, 0)) AS logistics,
       SUM(COALESCE(e.ads, 0))       AS ads,
       SUM(COALESCE(e.other, 0))     AS other,
       SUM(s.revenue - COALESCE(c.cogs,0) - COALESCE(e.commission,0) - COALESCE(e.logistics,0)
           - COALESCE(e.ads,0) - COALESCE(e.other,0)) AS profit,
       SUM(s.qty - COALESCE(c.covered, 0)) AS uncovered_qty
FROM s
JOIN products p     ON p.id = s.product_id
JOIN marketplaces m ON m.id = s.marketplace_id
LEFT JOIN c ON c.sale_id = s.id
LEFT JOIN e ON e.sale_id = s.id
GROUP BY p.id, m.id
ORDER BY profit DESC;
