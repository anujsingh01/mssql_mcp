// Which key is this server running with? Decided once, at start-up, from MSSQL_KEY.
// No key, or an unknown key, means the server refuses to start (fail closed).
import pack from "./company.cjs";
import { runReadOnly } from "./db.js";

const KEYS = pack.json("keys.json"); // the people and roles of the company this server serves

export function loadKey(id = process.env.MSSQL_KEY) {
  if (!id) throw new Error("MSSQL_KEY is not set. Every server must run with a key (see companies/<company>/keys.json).");
  const k = KEYS[id];
  if (!k) throw new Error(`Unknown key "${id}". Known keys: ${Object.keys(KEYS).join(", ")}`);
  if (!["owner", "branch", "department", "scoped"].includes(k.role)) throw new Error(`Key "${id}" has an unsupported role "${k.role}".`);
  if (k.role === "branch" && !(k.branches || []).length) throw new Error(`Key "${id}" lists no branches.`);
  if (k.role === "scoped" && !["regions", "channels", "segments", "reps"].some((f) => (k[f] || []).length)) throw new Error(`Key "${id}" limits nothing.`);
  if (k.toolset && !["sales", "supply", "service"].includes(k.toolset)) throw new Error(`Key "${id}" has an unknown toolset "${k.toolset}".`);
  return { id, toolset: "sales", ...k, branchCodes: null };
}

/** Looks up the branch codes behind a branch key's names. Fails closed if none are found. */
export async function resolveBranches(key) {
  if (key.role !== "branch" || key.branchCodes) return key;
  const params = {};
  const names = key.branches.map((n, i) => { params[`n${i}`] = n; return `@n${i}`; });
  const r = await runReadOnly(
    `SELECT DISTINCT [Branch Code] AS code, [Branch Name] AS name, Region AS region
     FROM dbo.[Branch (MIS)] WHERE [Branch Name] IN (${names.join(",")})`,
    { params }
  );
  if (!r.rowCount) throw new Error(`None of the branches ${key.branches.join(", ")} exist in the branch master. Refusing to answer.`);
  key.branchCodes = r.rows.map((x) => String(x.code));
  key.regions = [...new Set(r.rows.map((x) => x.region))];
  return key;
}
