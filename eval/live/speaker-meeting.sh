#!/bin/bash
# Live test of "who is speaking": three voices learn themselves by voice, then speak in a meeting; prints what
# Vaani heard (with speakers), the actions it proposes and the tasks it creates. Needs Vaani open on port 9333.
cd "$(dirname "$0")/../.." || exit 1
A=eval/live/audio/spk; C="node eval/live/cdp.mjs"
idle() { for i in $(seq 1 120); do s=$($C '(!talking && !busy && !voiceQueued && listening) ? "y" : "n"'); [ "$s" = "y" ] && return; sleep 0.25; done; }
play() { idle; sleep 1.5; afplay "$A/$1.aiff"; sleep 3; }
$C '(speakOn=true, startConversation(), "listening")' >/dev/null
for n in a1 a2 p1 p2 s1 s2; do play $n; done; sleep 5; idle
echo "== voices learned:"; grep "voice enroll" ~/Library/Application\ Support/Vaani/vaani.log | tail -6 | cut -c12-23,25-120
$C '(()=>{ if(!meeting) $("meetbtn").click(); meetingLog.length=0; $("noteslist").replaceChildren(); return "meeting on" })()' >/dev/null
for n in m1 m2 m3; do play $n; done; idle
echo "== meeting notes:"; $C 'meetingLog.map(m=>(m.who?m.who.name+": ":"(unknown): ")+m.text).join("\n")'
$C '(window.vaani.speakStop(), endConversation(), speakOn=false, "quiet")' >/dev/null
echo "== actions:"; node eval/live/ask.mjs "Vaani, what are the actions?" | cut -c1-900
node eval/live/ask.mjs "Yes, create all of them." | head -3 | cut -c1-300
python3 -c "
import json;b=json.load(open('data/companies/ttk-prestige/demo-board.json'));print('== board:');[print(' ',t['id'],t['owner_id'],'asked by',t['assigned_by_name'],'|',t['title'][:50]) for t in b['tasks']]"
