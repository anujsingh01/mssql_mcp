#!/bin/zsh
# Double-click to watch a model answer TTK questions, step by step.
cd "$(dirname "$0")"
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"
node eval/watch.js
