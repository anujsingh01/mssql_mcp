// Types a question into the running Vaani (speech on) and prints a timeline: when it starts and stops talking, what
// it says while thinking, and when the answer itself starts.  node eval/live/timeline.mjs "<question>"
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const q = process.argv[2];
const js = `(async()=>{ const ev=[]; const t0=Date.now(); let lastTalk=false, lastAloud=0, lastSpoke=false;
  const before=document.querySelector("#board .q")?.textContent; $("typedbox").value=${JSON.stringify(q)}; $("typed").requestSubmit();
  while(Date.now()-t0<60000){ const s=((Date.now()-t0)/1000).toFixed(1);
    if(talking!==lastTalk){ ev.push(s+"s "+(talking?"speaking starts":"speaking stops")); lastTalk=talking; }
    if(aloud.length>lastAloud){ ev.push(s+"s thinks aloud: "+aloud[aloud.length-1]); lastAloud=aloud.length; }
    if(spokeEarly&&!lastSpoke){ ev.push(s+"s answer's first sentence: "+saidSoFar); lastSpoke=true; }
    if(!busy && document.querySelector("#board .q")?.textContent!==before && !talking && !voiceQueued && Date.now()-t0>3000){ ev.push(s+"s done. SAY: "+(document.querySelector("#board .say")?.textContent||"")); break; }
    await new Promise(r=>setTimeout(r,100)); }
  return ev.join("\\n"); })()`;
console.log(execFileSync(process.execPath, [fileURLToPath(new URL("./cdp.mjs", import.meta.url)), js], { encoding: "utf8", timeout: 90000 }).trim());
