# Relay · E-commerce agent evaluation

Run an agent against fictional carts and orders. Inspect the actions it took, the state it left behind and the evidence behind each verdict. Protein Pantry is the first case study.

[Live dashboard](https://santhil-cyber.github.io/ai-agent-evaluation-platform/)

![Dashboard showing Protein GPT results](docs/dashboard.png)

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

## Protein GPT evaluation

Relay also tests the real Protein GPT chat handler. It compares the code at commit 6438823 (v1) with the current working copy (v2), using the same model for both.

| 27 Dec 2026, Gemini 2.5 Flash Lite | v1 | v2 |
| --- | --- | --- |
| All replies, 50 questions × 3 runs | 92 / 150 | 144 / 150 |
| Questions never used while fixing the chatbot | 86 / 123 | 117 / 123 |
| Questions passed in all three runs | 27 / 50 | 47 / 50 |

The run cost ₹2.36 at the conservative rate of ₹100 per dollar. It also found faults that v2 still has: an invented fibre figure (PG-010), a vegan request that sometimes shows no product (PG-015) and a wrong denial of bulk supply (PG-044).

```sh
export OPENROUTER_API_KEY=...   # use a dedicated key with limited credits
uv run python -m evalkit protein --bridge ../ProteinPantry/zippee-aisensy-bridge-debug
uv run python -m evalkit export --batch ID --reviewed
```

- **Sealed copy.** [protein.py](evalkit/protein.py) copies only the chatbot files to a temporary folder. The Node process has no credentials, no Redis, no store modules and no file access outside that folder. Its only way out is a model request, which the Python runner sends. The original repository is never changed.
- **Budget.** [pricing.protein.json](pricing.protein.json) stops the shared ledger at ₹25. Rejected requests are released, so an outage does not use it up.
- **Checks.** [protein_cases.py](evalkit/protein_cases.py) holds fixed checks for facts, false claims, products, links and privacy. No model marks another model. Provider errors are left out of the score and retried on the next run.
- **Limits.** One developer wrote the chatbot and the checks. Nine questions were already used while fixing it, so new ones are scored separately. Rate limiting is stubbed, and prices are invented. Passing a check does not prove every sentence is right, and nothing here measures sales.

## Live chats

The chatbot adds each chat to one anonymous daily total: messages, errors, AI outages, unanswered questions, speed and cost. The [public page](https://santhil-cyber.github.io/ai-agent-evaluation-platform/#live) reads those totals from a feed that holds numbers only. Totals include preview and test chats, and they do not grade each reply. Use the evaluation above for quality.

Questions the chatbot could not answer stay private. To see them next to the totals, build the dashboard and run:

```sh
uv run python -m evalkit monitor --bridge ../ProteinPantry/zippee-aisensy-bridge-debug
```

[monitor.py](evalkit/monitor.py) listens on this computer only and reads with the read-only Redis token. The token never reaches the browser, and nothing is saved or published.

## Free-only model pilot

After the offline setup, copy pricing.free.json to private/pricing.json for a new run. Provide OPENROUTER_API_KEY in the runner environment, then use the pilot command below. This preset requires the :free suffix and requests zero prompt, completion and request prices on both agent and judge calls. The local ledger holds a small reservation for each unfinished request. Successful free calls settle at zero. If a free provider is unavailable, pause instead of switching to paid routing. The API key stays outside the repository.

## Optional model runs

The simulator report uses no paid requests. The paid path is tested with a mock transport. It requires independent configuration before use.

1. Copy pricing.example.json to private/pricing.json after running offline. Choose three distinct provider prefixes and one fixed judge supporting JSON output. Replace all placeholder IDs and zeros. Set a conservative conversion rate including fees and per-call INR upper bounds covering up to 24,000 input bytes, provider overhead and 500 output tokens. Verify provider pricing before running. Set a matching provider-side credit cap. A local estimate cannot guarantee the amount a provider bills.
2. Set OPENROUTER_API_KEY in your shell or secret manager. No credentials belong in the browser. Use a dedicated key with limited credits. The following commands send synthetic conversations and product details to OpenRouter.
3. Run `uv run python -m evalkit pilot` for 10 cases × 3 models × 2 versions. Check usage in private/results.db, table charges. Unknown usage keeps its reservation. The ledger is shared across runs and stops before the configured estimate exceeds ₹500 by default. Only after reviewing usage, set continue_above_500 to true and increase limit up to ₹1,000. Keep the database to preserve the ledger.
4. Use `uv run python -m evalkit list` and `uv run python -m evalkit inspect --batch ID`. Run `uv run python -m evalkit calibrate --batch ID` to create a blind sample of ten judgments. Label the two fields per case and run again to measure agreement. Review disagreements before trusting scores.
5. Run `uv run python -m evalkit full` to extend the same configuration to at most 600 conversations. Existing records are skipped, including incomplete ones. Code, catalog and pricing configuration identify the batch except spending thresholds. Changing prompts creates a fresh batch. Stay within the remaining budget and disclose partial coverage.
6. Inspect the full report for sensitive fields and misleading claims. Only then run `uv run python -m evalkit export --batch ID --reviewed`. Automated pattern checks are a secondary safeguard. Rebuild dashboard/out. Keep private/ outside all public releases.

## Hosting

[pages.yml](.github/workflows/pages.yml) builds the static dashboard and publishes it to GitHub Pages when dashboard files change on main. It publishes only the saved reports in dashboard/public. The Live chats page then loads public totals from the chatbot. It has no API key and makes no model calls. Review every report before committing it, because the site is public. Do not connect it to a Shopify theme or production order system.
