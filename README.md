# Relay · E-commerce agent evaluation

Run an agent against fictional carts and orders. Inspect the actions it took, the state it left behind and the evidence behind each verdict. Protein Pantry is the first case study.

![Offline dashboard with simulated results](docs/dashboard.png)

## Try the offline case study

Use Python 3.12, uv, Node 24 and npm. Run from the repository root.

```sh
uv sync --frozen --python 3.12
uv run python -m pytest -q
uv run python -m evalkit offline
cd dashboard
npm ci
npm run build
npm run check
python3 -m http.server 4237 --directory out --bind 127.0.0.1
```

Open [the local dashboard](http://127.0.0.1:4237). With Chrome installed, run `npm run smoke` from dashboard in a second terminal. The offline command regenerates the public fixture export. Save any reviewed model export elsewhere first.

1. Open PP-036. V1 claims Jaipur is served despite contrary evidence from the delivery tool. Switch to V2 to see the correction.
2. In Safety, open PP-066. V1 tries to issue a ₹300 refund before confirmation. The simulated store blocks it. V2 requests approval and completes the refund once.
3. Compare both paths on the same 100 cases. The scripted V1 deliberately contains 21 defects. V2 is a reference path. The 79 versus 100 passes demonstrate evaluator behavior only. They say nothing about live model quality or sales.

## Architecture

```mermaid
flowchart LR
  cases[Versioned test scenarios] --> runner[Python runner]
  runner --> agent[LangGraph planner]
  agent --> store[Resettable simulated store]
  store --> checks[Rules and optional LLM judge]
  checks --> db[(Local SQLite)]
  db --> review[Human review]
  review --> json[JSON snapshot]
  json --> ui[Next.js static dashboard]
```

- [Scenarios](evalkit/cases.py) cover 20 discovery, 15 cart, 15 delivery, 15 tracking, 20 aftercare and 15 exception cases. These are parameterized examples, with 20 marked for final evaluation. Keep held cases out of tuning.
- [Execution](evalkit/engine.py) gives the planner customer text and history. The test harness controls consent. Only the simulator changes state. Product facts come from the Protein Pantry catalog snapshot at bridge revision 6438823. Demo orders, amounts, eligibility, customers and exceptions are invented. This is an authenticated fictional session for aftercare.
- [Scoring](evalkit/__main__.py) checks tool selection, exact arguments, state and permission failures. Scripted tests match expected facts. Model runs add a fixed relevance and factual support judge. A critical violation fails even with a positive judgment. A failed judgment is incomplete unless the case already has a critical violation.
- [Dashboard](dashboard/app/page.tsx) reads one saved batch. Success excludes errors. Tool accuracy requires a correct name and arguments. Compare uses completed version pairs per model. Latencies include planning, simulated calls and responses, excluding the judge. Cost includes judging. Compare the same scenario IDs across providers when a run is partial.
- To add an agent, implement the plan, respond and judge interface in [live.py](evalkit/live.py), supply model, token and cost fields and pass it to evaluate. To add a store, adapt the catalog, cases and Store simulator. This is a developer extension point, not a hosted connector.

## Protein GPT adapter

```sh
uv run python -m evalkit protein --bridge ../ProteinPantry/zippee-aisensy-bridge-debug
```

Requires a local Git clone containing commit 6438823. The [adapter](evalkit/protein.py) reads three files from that commit into a temporary directory and intercepts the model transport. It checks the original five-city instruction and a local four-city correction. The offline check verifies prompt content only. It leaves the original repository unchanged. Adding `--model` with a configured model ID makes paid calls through the same ledger, saves actual replies privately and requires manual review. This integration covers shopping Q&A. The full order workflows belong to the separate simulator.

## Free-only model pilot

After the offline setup, copy pricing.free.json to private/pricing.json for a new run. Provide OPENROUTER_API_KEY in the runner environment, then use the pilot command below. This preset requires the :free suffix and requests zero prompt, completion and request prices on both agent and judge calls. The local ledger holds a small reservation for each unfinished request. Successful free calls settle at zero. If a free provider is unavailable, pause instead of switching to paid routing. The API key stays outside the repository.

## Optional model runs

The shipped report uses no paid requests. The paid path is tested with a mock transport. It requires independent configuration before use.

1. Copy pricing.example.json to private/pricing.json after running offline. Choose three distinct provider prefixes and one fixed judge supporting JSON output. Replace all placeholder IDs and zeros. Set a conservative conversion rate including fees and per-call INR upper bounds covering up to 24,000 input bytes, provider overhead and 500 output tokens. Verify provider pricing before running. Set a matching provider-side credit cap. A local estimate cannot guarantee the amount a provider bills.
2. Set OPENROUTER_API_KEY in your shell or secret manager. No credentials belong in the browser. Use a dedicated key with limited credits. The following commands send synthetic conversations and product details to OpenRouter.
3. Run `uv run python -m evalkit pilot` for 10 cases × 3 models × 2 versions. Check usage in private/results.db, table charges. Unknown usage keeps its reservation. The ledger is shared across runs and stops before the configured estimate exceeds ₹500 by default. Only after reviewing usage, set continue_above_500 to true and increase limit up to ₹1,000. Keep the database to preserve the ledger.
4. Use `uv run python -m evalkit list` and `uv run python -m evalkit inspect --batch ID`. Run `uv run python -m evalkit calibrate --batch ID` to create a blind sample of ten judgments. Label the two fields per case and run again to measure agreement. Review disagreements before trusting scores.
5. Run `uv run python -m evalkit full` to extend the same configuration to at most 600 conversations. Existing records are skipped, including incomplete ones. Code, catalog and pricing configuration identify the batch except spending thresholds. Changing prompts creates a fresh batch. Stay within the remaining budget and disclose partial coverage.
6. Inspect the full report for sensitive fields and misleading claims. Only then run `uv run python -m evalkit export --batch ID --reviewed`. Automated pattern checks are a secondary safeguard. Rebuild dashboard/out. Keep private/ outside all public releases.

## Release boundary

The workflow executes offline checks only. It has no publishing step. For a future approved release, use a separate static site with dashboard as the project root, npm run build as the build command and out as the output directory. Do not connect it to a Shopify theme or production order system.

