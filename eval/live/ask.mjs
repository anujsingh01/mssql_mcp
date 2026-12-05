// Types a question into the running Vaani and prints the time, headline, spoken line and table.  node eval/live/ask.mjs "<question>"
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const q = process.argv[2];
const js = `(async()=>{ const before=document.querySelector("#board .q")?.textContent; $("typedbox").value=${JSON.stringify(q)}; const t=Date.now(); $("typed").requestSubmit();
 while(document.querySelector("#board .q")?.textContent===before || busy) { await new Promise(r=>setTimeout(r,100)); if(Date.now()-t>120000) return "timeout"; }
 const rows=[...document.querySelectorAll("#board table tr")].slice(0,8).map(r=>r.innerText.replace(/\\t/g," | ")).join(" / ");
 return ((Date.now()-t)/1000).toFixed(1)+" s\\n  HEAD: "+document.querySelector("#board .headline").textContent+"\\n  SAY: "+(document.querySelector("#board .say")?.textContent||"")+(rows?"\\n  TABLE: "+rows:"") })()`;
console.log(execFileSync(process.execPath, [fileURLToPath(new URL("./cdp.mjs", import.meta.url)), js], { encoding: "utf8", timeout: 150000 }).trim());
