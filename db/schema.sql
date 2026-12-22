-- EXPIM: товарный учёт и управленческая аналитика (прототип, SQLite).
-- Деньги хранятся в копейках (INTEGER), даты в ISO (YYYY-MM-DD).
-- Таблицы ниже черты "задел" в прототипе не заполняются, но показывают, куда встают интеграции и возвраты.

CREATE TABLE IF NOT EXISTS products (
  id    INTEGER PRIMARY KEY,
  sku   TEXT NOT NULL UNIQUE,          -- наш внутренний артикул, единый для всех площадок
  name  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplaces (
  id    INTEGER PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,          -- ozon, wb
  name  TEXT NOT NULL
);

-- Один товар = разные идентификаторы на разных площадках.
CREATE TABLE IF NOT EXISTS product_listings (
  id             INTEGER PRIMARY KEY,
  product_id     INTEGER NOT NULL REFERENCES products(id),
  marketplace_id INTEGER NOT NULL REFERENCES marketplaces(id),
  external_id    TEXT NOT NULL,        -- Ozon: offer_id / sku, WB: nmId / barcode
  UNIQUE (marketplace_id, external_id)
);

-- Поступление = партия закупки. Один товар закупается много раз по разным ценам.
CREATE TABLE IF NOT EXISTS receipts (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  date       TEXT NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  unit_cost  INTEGER NOT NULL CHECK (unit_cost >= 0)
);

CREATE TABLE IF NOT EXISTS sales (
  id             INTEGER PRIMARY KEY,
  product_id     INTEGER NOT NULL REFERENCES products(id),
  marketplace_id INTEGER NOT NULL REFERENCES marketplaces(id),
  date           TEXT NOT NULL,
  qty            INTEGER NOT NULL CHECK (qty > 0),
  unit_price     INTEGER NOT NULL CHECK (unit_price >= 0),
  external_id    TEXT,                 -- id операции на площадке, ключ идемпотентности
  UNIQUE (marketplace_id, external_id)
);

-- Финансовые операции площадки: комиссия, логистика, реклама и т.д.
-- sale_id заполнен, если расход относится к конкретной продаже; иначе расход висит на товаре/площадке/периоде.
CREATE TABLE IF NOT EXISTS expenses (
  id             INTEGER PRIMARY KEY,
  sale_id        INTEGER REFERENCES sales(id) ON DELETE CASCADE,
  product_id     INTEGER REFERENCES products(id),
  marketplace_id INTEGER REFERENCES marketplaces(id),
  date           TEXT NOT NULL,
  type           TEXT NOT NULL CHECK (type IN ('commission','logistics','ads','other')),
  amount         INTEGER NOT NULL
);

-- Результат FIFO: какая продажа из какой партии сколько штук списала и по какой цене.
-- Таблица производная: её всегда можно удалить и пересчитать из receipts + sales.
CREATE TABLE IF NOT EXISTS fifo_allocations (
  sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  unit_cost  INTEGER NOT NULL,
  PRIMARY KEY (sale_id, receipt_id)
);

CREATE INDEX IF NOT EXISTS ix_sales_date ON sales(date);
CREATE INDEX IF NOT EXISTS ix_sales_product ON sales(product_id, date);
CREATE INDEX IF NOT EXISTS ix_receipts_product ON receipts(product_id, date);
CREATE INDEX IF NOT EXISTS ix_expenses_sale ON expenses(sale_id);
CREATE INDEX IF NOT EXISTS ix_alloc_receipt ON fifo_allocations(receipt_id);

-- ---------------------------------------------------------------- задел

-- Возврат ссылается на продажу: единицы возвращаются в те же партии, из которых были списаны.
CREATE TABLE IF NOT EXISTS returns (
  id          INTEGER PRIMARY KEY,
  sale_id     INTEGER NOT NULL REFERENCES sales(id),
  date        TEXT NOT NULL,
  qty         INTEGER NOT NULL CHECK (qty > 0),
  external_id TEXT
);

-- Сырые ответы API как есть. Из них строятся sales / expenses / returns.
CREATE TABLE IF NOT EXISTS raw_events (
  id             INTEGER PRIMARY KEY,
  marketplace_id INTEGER NOT NULL REFERENCES marketplaces(id),
  kind           TEXT NOT NULL,        -- sale, return, finance, stock
  external_id    TEXT NOT NULL,        -- id операции на площадке
  op_date        TEXT NOT NULL,
  payload        TEXT NOT NULL,        -- JSON
  payload_hash   TEXT NOT NULL,        -- изменился hash = площадка поправила операцию задним числом
  received_at    TEXT NOT NULL,
  UNIQUE (marketplace_id, kind, external_id)
);

-- Журнал загрузок: какой период запрашивали, сколько пришло, сошлось ли с отчётом площадки.
CREATE TABLE IF NOT EXISTS sync_runs (
  id             INTEGER PRIMARY KEY,
  marketplace_id INTEGER NOT NULL REFERENCES marketplaces(id),
  kind           TEXT NOT NULL,
  period_from    TEXT NOT NULL,
  period_to      TEXT NOT NULL,
  started_at     TEXT NOT NULL,
  finished_at    TEXT,
  status         TEXT NOT NULL,        -- ok, error, mismatch
  rows_received  INTEGER,
  control_sum    INTEGER,
  error          TEXT
);
