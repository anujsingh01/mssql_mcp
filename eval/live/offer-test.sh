#!/bin/bash
# Live test of a spoken offer: ask by voice, wait for Vaani's answer and offer, answer "Yes", and show what was asked.
cd "$(dirname "$0")/../.." || exit 1
c() { node eval/live/cdp.mjs "$1"; }
idle() { for i in $(seq 1 200); do [ "$(c '(!talking && !busy && !voiceQueued && listening) ? "y" : "n"')" = "y" ] && return; sleep 0.25; done; }
T=$(date -u +%Y-%m-%dT%H:%M:%S)
c '(speakOn=true, startConversation(), "c")' >/dev/null; sleep 1.5
afplay "eval/live/audio/${1:-t4}.aiff"; sleep 2; idle
echo "offer waiting for a yes: $(c 'pendingOffer ? pendingOffer.ask : "(none)"')"
sleep 0.8; afplay eval/live/audio/yes.aiff; sleep 3; idle
c '(window.vaani.speakStop(), endConversation(), "stopped")' >/dev/null
awk -v t="$T" '$1>=t' ~/Library/Application\ Support/Vaani/vaani.log | grep -E '"final"|ask fast|"ask"|ask done' | cut -c12-23,25-200
echo "screen: $(c 'document.querySelector("#board .q")?.textContent + " | " + document.querySelector("#board .say")?.textContent')"
