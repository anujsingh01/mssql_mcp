// Owner-only tools: free exploration and SQL, the watchdog and the audit log.
// A non-owner key never has these registered, so they cannot be called at all.
import { z } from "zod";
import { runReadOnly, quoteIdent, settings } from "./db.js";
import { audited, readAudit } from "./audit.js";
import { FROM, KEPT, LINE, dataAsOf, windows, RULES_VERSION } from "./golden.js";

export function registerOwnerTools(server, key) {
  // The original tools returned MCP results themselves; unwrap them so the audit wrapper can log them.
  const reg = (name, def, fn) => server.registerTool(name, def, audited(key, name, async (args) => {
    const r = await fn(args);
    if (r.isError) throw new Error(r.content[0].text.replace(/^Error: /, ""));
    return JSON.parse(r.content[0].text);
  }));
  const text = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });
  const fail = (err) => ({ isError: true, content: [{ type: "text", text: `Error: ${err.message || err}` }] });

  const dbArg = z
    .string()
    .optional()
    .describe(`Database name. Defaults to ${settings.database}.`);

  reg(
    "list_databases",
    {
      title: "List databases",
      description: "Lists the user databases on the SQL Server (system databases excluded).",
      inputSchema: {},
    },
    async () => {
      try {
        const r = await runReadOnly(
          "SELECT name, state_desc, create_date FROM sys.databases WHERE database_id > 4 ORDER BY name"
        );
        return text(r.rows);
      } catch (e) { return fail(e); }
    }
  );

  reg(
    "list_tables",
    {
      title: "List tables and views",
      description:
        "Lists tables and views in a database with their approximate row counts. Optional name filter (substring, case-insensitive).",
      inputSchema: { database: dbArg, filter: z.string().optional().describe("Substring to match in the table name") },
    },
    async ({ database, filter }) => {
      try {
        const r = await runReadOnly(
          `SELECT s.name AS [schema], o.name AS [table], o.type_desc AS kind,
                  ISNULL(p.rows, 0) AS approx_rows
           FROM sys.objects o
           JOIN sys.schemas s ON s.schema_id = o.schema_id
           LEFT JOIN (SELECT object_id, SUM(rows) AS rows FROM sys.partitions WHERE index_id IN (0,1) GROUP BY object_id) p
             ON p.object_id = o.object_id
           WHERE o.type IN ('U','V')
             AND (@filter IS NULL OR o.name LIKE '%' + @filter + '%')
           ORDER BY s.name, o.name`,
          { database, maxRows: settings.maxRows, params: { filter: filter ?? null } }
        );
        return text({ database: database || settings.database, count: r.rowCount, truncated: r.truncated, tables: r.rows });
      } catch (e) { return fail(e); }
    }
  );

  reg(
    "describe_table",
    {
      title: "Describe table",
      description: "Shows the columns, types, nullability, primary key and foreign keys of a table or view.",
      inputSchema: {
        database: dbArg,
        table: z.string().describe("Table name, optionally schema-qualified like dbo.Orders"),
      },
    },
    async ({ database, table }) => {
      try {
        const [schemaName, tableName] = table.includes(".") ? table.split(".", 2) : ["dbo", table];
        const cols = await runReadOnly(
          `SELECT c.column_id AS ordinal, c.name AS [column], t.name AS type,
                  c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity,
                  CASE WHEN pk.column_id IS NOT NULL THEN 1 ELSE 0 END AS is_primary_key
           FROM sys.columns c
           JOIN sys.types t ON t.user_type_id = c.user_type_id
           JOIN sys.objects o ON o.object_id = c.object_id
           JOIN sys.schemas s ON s.schema_id = o.schema_id
           LEFT JOIN (SELECT ic.object_id, ic.column_id FROM sys.index_columns ic
                      JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id AND i.is_primary_key = 1) pk
             ON pk.object_id = c.object_id AND pk.column_id = c.column_id
           WHERE s.name = @schema AND o.name = @table
           ORDER BY c.column_id`,
          { database, params: { schema: schemaName, table: tableName } }
        );
        if (cols.rowCount === 0) throw new Error(`Table ${schemaName}.${tableName} not found.`);
        const fks = await runReadOnly(
          `SELECT fk.name AS constraint_name, pc.name AS [column],
                  rs.name + '.' + ro.name AS references_table, rc.name AS references_column
           FROM sys.foreign_keys fk
           JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
           JOIN sys.objects po ON po.object_id = fk.parent_object_id
           JOIN sys.schemas ps ON ps.schema_id = po.schema_id
           JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
           JOIN sys.objects ro ON ro.object_id = fk.referenced_object_id
           JOIN sys.schemas rs ON rs.schema_id = ro.schema_id
           JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
           WHERE ps.name = @schema AND po.name = @table`,
          { database, params: { schema: schemaName, table: tableName } }
        );
        return text({ table: `${schemaName}.${tableName}`, columns: cols.rows, foreign_keys: fks.rows });
      } catch (e) { return fail(e); }
    }
  );

  reg(
    "sample_rows",
    {
      title: "Sample rows",
      description: "Returns the first few rows of a table so you can see real values.",
      inputSchema: {
        database: dbArg,
        table: z.string().describe("Table name, optionally schema-qualified"),
        limit: z.number().int().min(1).max(100).default(10),
      },
    },
    async ({ database, table, limit }) => {
      try {
        const [schemaName, tableName] = table.includes(".") ? table.split(".", 2) : ["dbo", table];
        const r = await runReadOnly(
          `SELECT TOP (${limit}) * FROM ${quoteIdent(schemaName)}.${quoteIdent(tableName)}`,
          { database, maxRows: limit }
        );
        return text(r);
      } catch (e) { return fail(e); }
    }
  );

  reg(
    "run_query",
    {
      title: "Run read-only SQL query",
      description:
        `Runs a single SELECT query and returns the rows. Anything that modifies data is rejected. ` +
        `Results are capped at ${settings.maxRows} rows and ${settings.timeoutMs / 1000} seconds; ` +
        `use aggregation (GROUP BY) rather than pulling raw rows for KPIs.`,
      inputSchema: {
        database: dbArg,
        sql: z.string().describe("T-SQL SELECT statement"),
        max_rows: z.number().int().min(1).max(settings.maxRows).optional(),
      },
    },
    async ({ database, sql: sqlText, max_rows }) => {
      try {
        const r = await runReadOnly(sqlText, { database, maxRows: max_rows });
        return text(r);
      } catch (e) { return fail(e); }
    }
  );

  server.registerTool("audit_log", {
    title: "Audit log",
    description: "Who asked what, when, and whether it was answered, blocked or failed. Newest first.",
    inputSchema: {
      limit: z.number().int().min(1).max(500).default(50),
      key: z.string().optional().describe("Only this key, e.g. branch-chennai"),
      outcome: z.enum(["ok", "blocked", "error"]).optional(),
    },
  }, audited(key, "audit_log", async (a) => ({ entries: readAudit(a) })));

  server.registerTool("watchdog", {
    title: "Watchdog",
    description: "Runs the overnight data-health checks: data freshness, recent product and customer master edits that move numbers, possible duplicate customers, and sales lines with unknown branch or product.",
    inputSchema: {},
  }, audited(key, "watchdog", async () => {
    const asOf = await dataAsOf();
    const w = await windows("YTD");
    const checks = [];
    const add = (name, status, finding, detail) => checks.push({ check: name, status, finding, ...(detail ? { detail } : {}) });

    const days = Math.round((Date.now() - new Date(asOf + "T00:00:00Z").getTime()) / 86400000);
    add("Data freshness", days <= 2 ? "ok" : "attention", `Latest billing date is ${asOf} (${days} day(s) ago).`);

    const pm = await runReadOnly(`SELECT TOP 15 Product_Code AS code, Product_Description_With_Code AS product, Product_Category AS category, Business_Segment AS segment, Changed_date AS changed
      FROM dbo.PB_Product_Master WHERE TRY_CONVERT(date, Changed_date, 105) >= DATEADD(day, -7, CAST(GETDATE() AS date))
      ORDER BY TRY_CONVERT(date, Changed_date, 105) DESC`, { maxRows: 15 });
    add("Product master edits, last 7 days", pm.rowCount ? "attention" : "ok",
      pm.rowCount ? `${pm.rowCount}${pm.rowCount === 15 ? "+" : ""} product(s) changed. A category change moves past dashboard numbers.` : "No product changes.", pm.rows);

    const cm = await runReadOnly(`SELECT TOP 15 BillToParty AS code, BillToPartyName AS customer, Channel AS channel, ChangedOn AS changed
      FROM dbo.PB_Customer_Master WHERE TRY_CONVERT(date, ChangedOn, 104) >= DATEADD(day, -7, CAST(GETDATE() AS date))
      ORDER BY TRY_CONVERT(date, ChangedOn, 104) DESC`, { maxRows: 15 });
    add("Customer master edits, last 7 days", cm.rowCount ? "attention" : "ok",
      cm.rowCount ? `${cm.rowCount}${cm.rowCount === 15 ? "+" : ""} customer(s) changed. A channel change moves past dashboard numbers.` : "No customer changes.", cm.rows);

    const norm = "LEFT(UPPER(REPLACE(REPLACE(REPLACE(REPLACE(c.BillToPartyName,' ',''),'.',''),',',''),'-','')), 10)";
    const dup = await runReadOnly(`SELECT TOP 10 ${norm} AS name_start, COUNT(DISTINCT s.CustomerCode) AS codes,
        MIN(c.BillToPartyName) AS example_1, MAX(c.BillToPartyName) AS example_2, SUM(${LINE.revenue}) AS revenue_ytd
      ${FROM} WHERE s.BillingDate >= @cf AND s.BillingDate < @ct AND s.SalesOrg = 'DOM' AND ${KEPT} AND c.BillToPartyName IS NOT NULL
      GROUP BY ${norm} HAVING COUNT(DISTINCT s.CustomerCode) > 1 ORDER BY revenue_ytd DESC`, { params: w.params, maxRows: 10 });
    add("Possible duplicate customers (same first 10 letters, different codes)", dup.rowCount ? "attention" : "ok",
      dup.rowCount ? "Big customers may look smaller in top-10 lists that group by name." : "None found.",
      dup.rows.map((x) => ({ ...x, revenue_ytd_crore: Number((Number(x.revenue_ytd) / 1e7).toFixed(2)), revenue_ytd: undefined })));

    const unk = await runReadOnly(`SELECT SUM(CASE WHEN b.[Branch Code] IS NULL THEN 1 ELSE 0 END) AS no_branch,
        SUM(CASE WHEN p.Product_Code IS NULL THEN 1 ELSE 0 END) AS no_product, COUNT(*) AS lines
      ${FROM} WHERE s.BillingDate >= @cf AND s.BillingDate < @ct AND ${KEPT}`, { params: w.params });
    const u = unk.rows[0];
    add("Sales lines this year with unknown branch or product", (u.no_branch || u.no_product) ? "attention" : "ok",
      `${u.no_branch} line(s) with no branch match and ${u.no_product} with no product match, out of ${u.lines}.`);

    const fut = await runReadOnly("SELECT COUNT(*) AS n FROM dbo.Sales_Transactions_Detail WHERE BillingDate > GETDATE()");
    add("Future-dated sales lines", fut.rows[0].n ? "attention" : "ok", `${fut.rows[0].n} line(s) dated after today.`);

    return {
      summary: `${checks.filter((c) => c.status === "attention").length} of ${checks.length} checks need attention.`,
      checks,
      receipt: { tool: "watchdog", key: key.label, rules_version: RULES_VERSION, data_as_of: asOf, your_key_hid: "Nothing. Owner key." },
    };
  }));
}
