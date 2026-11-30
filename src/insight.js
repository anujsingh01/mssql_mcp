// Insight questions for the sales keys: a month-by-month trend and a month-end forecast.
// They read the company's morning copy; the key's row filter applies as everywhere else.
import { z } from "zod";
import { audited } from "./audit.js";
import { RULES_VERSION, hiddenBy } from "./golden.js";
import * as local from "./local.js";

const measure = z.enum(["quantity", "revenue"]).default("revenue").describe("quantity = pieces sold; revenue = domestic revenue in rupees");
const filters = {
  branch: z.string().optional().describe("Branch name, e.g. Chennai"),
  region: z.string().optional().describe("South, East, North or West"),
  channel: z.string().optional().describe("Customer channel, e.g. ARD"),
};
function needCopy() {
  const info = local.localInfo();
  if (!info) throw new Error("The morning copy is not on this computer yet. Refresh the data first.");
  return info;
}
const rcpt = (key, tool, info, extra) => ({
  tool, key: key.label, rules_version: RULES_VERSION, data_as_of: info.data_as_of,
  source: `Morning copy made ${new Date(info.synced_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (sales up to ${info.data_as_of})`,
  your_key_hid: hiddenBy(key), ...extra,
});

export function registerInsight(server, key) {
  server.registerTool("sales_trend", {
    title: "Sales trend",
    description: "Month-by-month pieces or domestic revenue for the last months, each against the same month last year. Use it for 'how is the trend', 'is it getting better', seasonality. The current month is partial.",
    inputSchema: { measure, months: z.number().int().min(3).max(19).default(12), ...filters },
  }, audited(key, "sales_trend", async ({ measure, months, ...f }) => {
    const info = needCopy();
    const rows = local.trend(key, f, measure, months, info.data_as_of);
    return { answer: { measure: measure === "revenue" ? "domestic revenue (rupees)" : "pieces", months: rows, note: `The last month (${rows.at(-1)?.month}) is only partly over; it is compared with the same dates last year, not the whole month.` },
      receipt: rcpt(key, "sales_trend", info, { compared_with: "Same month last year" }) };
  }));

  server.registerTool("daily_sales", {
    title: "Daily sales",
    description: "Day by day pieces or domestic revenue for the last few days (default 7, ending on the latest day loaded, which may be today, still in progress; the answer names today and yesterday), each against the same weekday a week before and the same date last year. Use it for 'how were sales yesterday', 'on 25 November', 'this week day by day'. Pass as_of for a particular day. Show as a \"bar\" or \"line\" chart.",
    inputSchema: { measure, days: z.number().int().min(1).max(31).default(7), as_of: z.string().optional().describe("Last day to show, like 2026-11-25. Defaults to the latest day loaded."), ...filters },
  }, audited(key, "daily_sales", async ({ measure, days, as_of, ...f }) => {
    const info = needCopy();
    if (as_of && !/^\d{4}-\d{2}-\d{2}$/.test(as_of)) throw new Error("as_of must look like 2026-11-25");
    if (as_of && as_of > info.data_as_of) throw new Error(`Sales are loaded up to ${info.data_as_of} only; ${as_of} is not in yet.`);
    // The copy can hold part of the day it was made: that day is "today, in progress", and yesterday is the day before.
    const madeOn = new Date(info.synced_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const yesterday = new Date(Date.parse(madeOn + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    const rows = local.daily(key, f, measure, days, as_of || info.data_as_of, madeOn);
    return { answer: { measure: measure === "revenue" ? "domestic revenue (rupees)" : "pieces", today: madeOn, yesterday, latest_day_loaded: info.data_as_of,
      copy_made: new Date(info.synced_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), days: rows,
      note: "One day swings with the weekday, holidays and billing runs: compare with the same weekday last week first, and say which day it was. A day marked in_progress is not over: never compare it as a full day." },
      receipt: rcpt(key, "daily_sales", info, { compared_with: "Same weekday last week, and the same date last year" }) };
  }));

  server.registerTool("target_progress", {
    title: "Progress against target",
    description: "Target against actual for this month, quarter, year so far or the whole financial year: the target, the target up to today, what is achieved, the achievement %, what is still needed and how much is needed per remaining day. Optional branch, region or budget category (e.g. MIXER GRINDER, COOKWARE). Domestic sales. Always mention the label: these are planning targets about 1% different from the dashboard.",
    inputSchema: { measure, period: z.enum(["MTD", "QTD", "YTD", "FY"]).default("MTD").describe("MTD this month, QTD this quarter, YTD this financial year so far, FY the whole financial year"),
      branch: filters.branch, region: filters.region, channel: filters.channel, category: z.string().optional().describe("Budget category, e.g. MIXER GRINDER, COOKWARE, GAS STOVES") },
  }, audited(key, "target_progress", async ({ measure, period, category, ...f }) => {
    const info = needCopy();
    return { answer: local.targetProgress(key, f, measure, period, info.data_as_of, category),
      receipt: rcpt(key, "target_progress", info, { compared_with: "Planning targets (SalesTargetsFY27), about 1% different from the dashboard" }) };
  }));

  server.registerTool("budget_vs_actual", {
    title: "Sales against budget",
    description: "The 8 budget KPIs for this month, quarter, year so far or the whole financial year: sales revenue, sales quantity and total quantity against budget (achievement % and variance, both against the budget up to today and the whole period), free quantity, and revenue per unit against budget. Domestic sales. Optional channel, segment or budget category; 'by' lists every channel, segment or category against its own budget in one call. The budget has no branch split. Always mention the label.",
    inputSchema: { period: z.enum(["MTD", "QTD", "YTD", "FY"]).default("YTD").describe("MTD this month, QTD this quarter, YTD this financial year so far, FY the whole financial year"),
      channel: filters.channel, segment: z.string().optional().describe("Product segment, e.g. APPLIANCES, TRADITIONAL, SPARES"),
      category: z.string().optional().describe("Budget category, e.g. MIXER GRINDER, COOKWARE"), branch: filters.branch, region: filters.region,
      by: z.enum(["channel", "segment", "category"]).optional().describe("Also list each channel, segment or budget category against its own budget, furthest behind first") },
  }, audited(key, "budget_vs_actual", async ({ period, category, by, ...f }) => {
    const info = needCopy();
    return { answer: local.budgetVsActual(key, f, period, info.data_as_of, category, by),
      receipt: rcpt(key, "budget_vs_actual", info, { compared_with: "Budget (BUDGET_WIP), national by channel and product" }) };
  }));

  server.registerTool("customer_history", {
    title: "One customer's history",
    description: "One customer's domestic sales month by month (with the same month last year), across every code of that business your key covers: last order, days since, the usual gap between orders, branches and the products they bought most. Use it for 'tell me more about <customer>', 'why did <customer> stop ordering', 'show <customer>'s sales'. Give a name (part of it is fine) or a customer code. If several customers match, it returns them to choose from.",
    inputSchema: { customer: z.string().describe("Customer name (or part of it) or customer code"), months: z.number().int().min(3).max(18).default(12) },
  }, audited(key, "customer_history", async ({ customer, months }) => {
    const info = needCopy();
    return { answer: local.customerHistory(key, customer, months, info.data_as_of),
      receipt: rcpt(key, "customer_history", info, { compared_with: "Same month last year" }) };
  }));

  server.registerTool("month_end_forecast", {
    title: "Month-end forecast",
    description: "Where this month is likely to land, from the pace so far: last year's month-end pattern scaled to this year's pace, plus a simple daily run-rate, against last year's full month.",
    inputSchema: { measure, ...filters },
  }, audited(key, "month_end_forecast", async ({ measure, ...f }) => {
    const info = needCopy();
    return { answer: { measure: measure === "revenue" ? "domestic revenue (rupees)" : "pieces", ...local.forecast(key, f, measure, info.data_as_of) },
      receipt: rcpt(key, "month_end_forecast", info, { compared_with: "Same month last year, full and to date" }) };
  }));
}
