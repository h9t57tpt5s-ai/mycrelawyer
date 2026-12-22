#!/bin/bash
# Run the Case Value Calculator's function on this Mac with every model call
# answered from scripts/local_model_bridge.ts instead of the Anthropic API.
# No API key is read and nothing is billed. See the bridge file for how the
# answers get written. Function on http://localhost:8000, bridge on :8787.
#
#   BRIDGE_RUN=run1 scripts/run_local_calculator_bridge.sh
set -euo pipefail
cd "$(dirname "$0")/.."
unset ANTHROPIC_WORKSPACE_ID ANTHROPIC_AUTH_TOKEN || true
export ANTHROPIC_API_KEY="bridge-no-key"          # a real key is never loaded
export ANTHROPIC_BASE_URL="http://127.0.0.1:8787"
export BRIDGE_RUN="${BRIDGE_RUN:-run1}"
export LOCAL_CITATIONS_FILE="$PWD/case_valuation_project/data/claim_citations_v2.json"
export LOCAL_CASE_DATA_FILE="$PWD/js/case-valuation-data.js"
export AUTOMATION_SECRET="local-test"
export SUPABASE_URL="http://127.0.0.1:9"          # never contacted in local mode
export SUPABASE_SERVICE_ROLE_KEY="local-unused"
deno run --allow-net=127.0.0.1 --allow-read --allow-write --allow-env scripts/local_model_bridge.ts &
BRIDGE_PID=$!
trap 'kill $BRIDGE_PID 2>/dev/null || true' EXIT
deno run --allow-net=127.0.0.1,localhost,0.0.0.0 --allow-env --allow-read supabase/functions/case-valuation-analyze/index.ts
