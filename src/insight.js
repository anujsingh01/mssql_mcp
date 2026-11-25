// Insight questions for the sales keys: a month-by-month trend and a month-end forecast.
// They read the morning copy (data/local.sqlite); the key's row filter applies as everywhere else.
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
