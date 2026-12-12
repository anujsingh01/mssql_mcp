// The shape of a company's morning copy, shared by the real copy (scripts/sync-local.js) and the made-up
// demo copy (scripts/make-demo-copy.js), so the same answer code works on every company's copy.
export const FACT = "CREATE TABLE IF NOT EXISTS fact (d INTEGER, b TEXT, c TEXT, p TEXT, t TEXT, o TEXT, q REAL, r REAL, rp REAL, np INTEGER, fq REAL, qn REAL)";
export const META = "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)";
export const LISTS = {
  product: "code TEXT PRIMARY KEY, name TEXT, segment TEXT, category TEXT, bcat TEXT",
  target: "ym INTEGER, office TEXT, channel TEXT, division TEXT, bcat TEXT, qty REAL, value REAL, n INTEGER",
  budget: "ym INTEGER, channel TEXT, product TEXT, tos TEXT, qty REAL, free REAL, value REAL, n INTEGER",
  customer: "code TEXT PRIMARY KEY, name TEXT, channel TEXT, n INTEGER",
  branch: "code TEXT PRIMARY KEY, name TEXT, region TEXT, n INTEGER",
};

/** The joined view, and a small pre-summed table for questions that need no product, customer or rep detail. */
export function finishCopy(db) {
  db.exec(`DROP VIEW IF EXISTS v;
  CREATE VIEW v AS SELECT f.d, f.q, f.r, f.rp, f.np, f.fq, f.qn, f.o AS org, f.t AS tso, f.c AS customer_code, f.p AS product_code,
    b.name AS branch, b.region AS region, COALESCE(NULLIF(cu.channel, ''), CASE WHEN f.o = 'EXP' THEN 'Exports' END) AS channel,
    pr.segment AS segment, pr.category AS category, pr.bcat AS bcat, pr.name AS product, cu.name AS customer
  FROM fact f LEFT JOIN branch b ON b.code = f.b LEFT JOIN customer cu ON cu.code = f.c LEFT JOIN product pr ON pr.code = f.p;
  DROP TABLE IF EXISTS cube;
  CREATE TABLE cube AS SELECT d, org, branch, region, channel, segment, category, SUM(q) AS q, SUM(r) AS r FROM v GROUP BY d, org, branch, region, channel, segment, category;
  CREATE INDEX IF NOT EXISTS fact_d ON fact (d); CREATE INDEX IF NOT EXISTS fact_c ON fact (c, d); CREATE INDEX IF NOT EXISTS fact_t ON fact (t, d); CREATE INDEX IF NOT EXISTS fact_p ON fact (p, d); CREATE INDEX cube_d ON cube (d);`);
}
