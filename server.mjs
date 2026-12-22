// Запуск: node server.mjs  ->  http://localhost:3000
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openDb, addReceipt, addSale, seed } from "./src/db.mjs";
import { getData } from "./src/report.mjs";

mkdirSync(new URL("./data/", import.meta.url), { recursive: true });
const db = openDb(process.env.DB_PATH || fileURLToPath(new URL("./data/expim.db", import.meta.url)));
const port = Number(process.env.PORT) || 3000;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};
const body = async (req) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || "{}");
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(new URL("./public/index.html", import.meta.url)));
    }
    if (req.method === "GET" && url.pathname === "/api/data") {
      const from = url.searchParams.get("from"), to = url.searchParams.get("to");
      return json(res, 200, getData(db, isDate(from) ? from : undefined, isDate(to) ? to : undefined));
    }
    if (req.method === "POST" && url.pathname === "/api/receipts") return json(res, 201, { id: addReceipt(db, await body(req)) });
    if (req.method === "POST" && url.pathname === "/api/sales") return json(res, 201, { id: addSale(db, await body(req)) });
    if (req.method === "POST" && url.pathname === "/api/reset") { seed(db); return json(res, 200, { ok: true }); }
    json(res, 404, { error: "Не найдено" });
  } catch (e) {
    json(res, 400, { error: e.message });
  }
}).listen(port, () => console.log(`EXPIM аналитика: http://localhost:${port}`));
