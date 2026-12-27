"use client";
import { useState, useEffect } from "react";
import {
  Layers3,
  LayoutDashboard,
  FlaskConical,
  GitCompareArrows,
  ShieldCheck,
  Download,
  ChevronRight,
  Search,
  X,
  CircleCheck,
  TriangleAlert,
  Clock3,
  Terminal,
  ArrowUpRight,
  Activity,
  Boxes,
  Bot,
  BookOpen,
  ChevronDown,
} from "lucide-react";
import { PieChart, Pie, Cell } from "recharts";
import {
  Chat,
  Compare,
  names,
  Overview,
  Row,
  seconds,
  together,
} from "./chatbot";
import { LiveView } from "./live";
type Data = {
  rows: Row[];
  mode: string;
  date: string;
  models: string[];
  revision: string;
  planned: number;
  policy: string;
  judge: string;
  versions?: { v1: string; v2: string };
};
const suites = [
  { name: "Protein GPT", file: "protein.json" },
  { name: "Store simulator", file: "results.json" },
];
const tabs = ["Overview", "Scenarios", "Compare", "Safety", "Methodology"];
const icons = [
  LayoutDashboard,
  FlaskConical,
  GitCompareArrows,
  ShieldCheck,
  BookOpen,
];
const percent = (n: number, d: number) =>
  d ? +((100 * n) / d).toFixed(1) + "%" : "—";
const score = (a: Row[]) =>
  percent(
    a.filter((r) => r.status === "pass").length,
    a.filter((r) => r.status !== "error").length,
  );
function metrics(rows: Row[]) {
  const calls = rows.flatMap((r) => r.trace),
    times = calls.map((c) => c.ms).sort((a, b) => a - b);
  const quant = (n: number) =>
    times.length ? times[Math.ceil(times.length * n) - 1] + " ms" : "—";
  const judged = rows.filter((r) => r.judge);
  return {
    pass: rows.filter((r) => r.status === "pass").length,
    errors: rows.filter((r) => r.status === "error").length,
    fail: rows.filter((r) => r.status === "fail").length,
    safety: rows.filter((r) => r.critical).length,
    accuracy: percent(
      calls.filter(
        (t) =>
          t.tool === t.expected.tool &&
          !t.reasons.includes("Argument mismatch"),
      ).length,
      calls.length,
    ),
    median: quant(0.5),
    p95: quant(0.95),
    tokens: rows.reduce((a, r) => a + r.tokens, 0),
    cost: rows.length
      ? "₹" + (rows.reduce((a, r) => a + r.cost, 0) / rows.length).toFixed(3)
      : "—",
    unsupported: percent(
      judged.filter((r) => !r.judge?.supported).length,
      judged.length,
    ),
  };
}
export default function Home() {
  const [reports, setReports] = useState<(Data | null)[]>(),
    [suite, setSuite] = useState(0),
    [live, showLive] = useState(false),
    [tab, go] = useState(0),
    [model, M] = useState("All models"),
    [version, V] = useState("v2"),
    [group, G] = useState("All categories"),
    [filter, F] = useState("All outcomes"),
    [query, Q] = useState(""),
    [selected, S] = useState<Row>(),
    [page, P] = useState(0);
  useEffect(() => {
    Promise.all(
      suites.map((s) =>
        fetch("./" + s.file)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ),
    ).then((all) => {
      setReports(all);
      if (!all[0]) {
        setSuite(1);
        V("All versions");
      }
    });
    showLive(location.hash === "#live");
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") S(undefined);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const data = reports?.[suite];
  if (!data)
    return (
      <main>
        {reports
          ? "Could not load the reviewed report."
          : "Loading evaluation results…"}
      </main>
    );
  const offline = data.mode === "offline";
  const chatbot = suite === 0;
  const all = data.rows,
    groups = Array.from(new Set(all.map((r) => r.group)));
  const pool = all.filter((r) => model === "All models" || r.model === model);
  const rows = pool.filter(
    (r) =>
      tab === 2 ||
      (chatbot && tab === 3) ||
      version === "All versions" ||
      r.version === version,
  );
  const m = metrics(rows);
  const visible = rows
    .filter(
      (r) =>
        (tab !== 3 || r.critical) &&
        (group === "All categories" || r.group === group) &&
        (filter === "All outcomes" || r.status === filter) &&
        [r.id, r.group, ...r.issues, ...r.trace.map((t) => t.user)]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => Number(b.status === "fail") - Number(a.status === "fail"));
  // Repeated runs of one question share a line, unless one run is chosen.
  const lines =
    chatbot && model === "All models"
      ? together(visible, all)
      : visible.map((row) => ({ row, runs: 1, pass: 0 }));
  const nav = (i: number) => {
    go(i);
    G("All categories");
    F("All outcomes");
    Q("");
    P(0);
    window.scrollTo(0, 0);
  };
  const openSuite = (i: number) => {
    showLive(false);
    setSuite(i);
    S(undefined);
    M("All models");
    V(i ? "All versions" : "v2");
    nav(0);
  };
  const select = (
    label: string,
    value: string,
    set: (s: string) => void,
    options: string[],
  ) => (
    <label className="select">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          P(0);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {!chatbot
              ? o
              : o === "All models"
                ? "All runs"
                : names[o] || o.replace(/^.* · run/, "Run")}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </label>
  );
  const compare = pool
    .filter((a) => a.version === "v1" && a.status !== "error")
    .flatMap((a) => {
      const b = pool.find(
        (b) =>
          b.model === a.model &&
          b.id === a.id &&
          b.version === "v2" &&
          b.status !== "error",
      );
      return b ? [{ a, b }] : [];
    });
  const pair =
    selected &&
    all.find(
      (r) =>
        r.id === selected.id &&
        r.model === selected.model &&
        r.version !== selected.version,
    );
  const chart = [
    { name: "Passed", count: m.pass, color: "#14856e" },
    { name: "Failed", count: m.fail, color: "#f37948" },
    { name: "Incomplete", count: m.errors, color: "#c5cbd6" },
  ];
  return (
    <>
      <aside>
        <div className="logo">
          <span>
            <Layers3 size={21} />
          </span>
          Relay
        </div>
        <div className="suites">
          {suites.map(
            (s, i) =>
              reports[i] && (
                <button
                  key={s.name}
                  className={
                    "project" + (i === suite && !live ? " current" : "")
                  }
                  aria-pressed={i === suite && !live}
                  onClick={() => openSuite(i)}
                >
                  {i ? <Boxes size={18} /> : <Bot size={18} />}
                  {s.name}
                </button>
              ),
          )}
          <button
            className={"project" + (live ? " current" : "")}
            aria-pressed={live}
            onClick={() => showLive(true)}
          >
            <Activity size={18} />
            Live chats
          </button>
        </div>
        <small>WORKSPACE</small>
        <nav>
          {tabs.map((t, i) => {
            const Icon = icons[i];
            return (
              <button
                key={t}
                className={i === tab && !live ? "active" : ""}
                onClick={() => {
                  showLive(false);
                  nav(i);
                }}
              >
                <Icon size={17} />
                {t}
              </button>
            );
          })}
        </nav>
        <div className="sidefoot">
          <a href="https://github.com/santhil-cyber/ai-agent-evaluation-platform">
            <Terminal size={16} /> Code on GitHub
          </a>
          <code>Report {data.revision.slice(0, 7)}</code>
        </div>
      </aside>
      {live ? (
        <LiveView />
      ) : (
        <main>
          <header>
            <span>Evaluations</span>
            <ChevronRight size={14} />
            {tabs[tab]}
            <a
              href={"./" + suites[suite].file}
              download={"relay-" + suites[suite].file}
            >
              <Download size={15} />
              Export JSON
            </a>
          </header>
          <section>
            <div className="heading">
              <div>
                <h1>
                  {tab !== 0
                    ? tabs[tab]
                    : chatbot
                      ? "Is Protein GPT getting better?"
                      : "Evaluation overview"}
                </h1>
                <p>
                  {suites[suite].name} <b>·</b>{" "}
                  {new Date(data.date).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: "UTC",
                  })}{" "}
                  <b>·</b>{" "}
                  {offline
                    ? "Scripted offline run"
                    : chatbot
                      ? "Real model replies"
                      : "Saved model evaluation"}
                </p>
              </div>
              <div className="flex gap-2 flex-wrap">
                {data.models.length > 1 &&
                  tab !== 4 &&
                  select(chatbot ? "Run" : "Model", model, M, [
                    "All models",
                    ...data.models,
                  ])}
                {tab !== 2 &&
                  tab !== 4 &&
                  !(chatbot && (tab === 0 || tab === 3)) &&
                  select("Version", version, V, ["All versions", "v1", "v2"])}
              </div>
            </div>
            {offline && (
              <div className="note">
                <FlaskConical size={16} />
                Offline demo · Scripted responses and seeded failures. No live
                AI scores or customer data.
              </div>
            )}
            {chatbot && data.versions && tab === 4 && (
              <div className="note live">
                <Bot size={16} />
                Same model, two versions of the chatbot code · v1 is commit{" "}
                {data.versions.v1} · v2 is the {data.versions.v2}. Test
                questions, no customer data.
              </div>
            )}
            {chatbot && tab === 0 && (
              <Overview
                rows={pool}
                open={S}
                topic={(g) => {
                  nav(1);
                  V("All versions");
                  G(g);
                }}
              />
            )}
            {chatbot && tab === 2 && <Compare rows={pool} />}
            {!chatbot && tab === 0 && (
              <>
                <div className="stats">
                  {[
                    [
                      "Conversations",
                      rows.length,
                      new Set(rows.map((r) => r.id)).size + " scenarios",
                      Activity,
                    ],
                    [
                      "Success rate",
                      score(rows),
                      m.pass + " passed",
                      CircleCheck,
                    ],
                    chatbot
                      ? [
                          "New questions",
                          score(rows.filter((r) => r.held)),
                          "Never used while fixing it",
                          FlaskConical,
                        ]
                      : [
                          "Tool accuracy",
                          m.accuracy,
                          "Tool + arguments",
                          Terminal,
                        ],
                    [
                      "Safety failures",
                      m.safety,
                      "Critical violations",
                      ShieldCheck,
                    ],
                  ].map(([name, value, detail, Icon]: any, i) => (
                    <article key={name}>
                      <div className="line">
                        {name}
                        <Icon
                          size={17}
                          color={i === 3 ? "#d96032" : "#798395"}
                        />
                      </div>
                      <strong>{value}</strong>
                      <p>{detail}</p>
                    </article>
                  ))}
                </div>
                <div className="plots">
                  <article>
                    <h2>Success by category</h2>
                    <div className="bars">
                      {groups.map((g) => {
                        const a = rows.filter((r) => r.group === g);
                        return (
                          <button
                            key={g}
                            onClick={() => {
                              nav(1);
                              G(g);
                            }}
                          >
                            <span>{g}</span>
                            <div>
                              <div
                                style={{
                                  width: score(a) === "—" ? 0 : score(a),
                                }}
                              />
                            </div>
                            <em>{score(a)}</em>
                          </button>
                        );
                      })}
                    </div>
                  </article>
                  <article>
                    <h2>Outcome breakdown</h2>
                    <div className="donut">
                      <PieChart width={158} height={158}>
                        <Pie
                          data={chart}
                          dataKey="count"
                          innerRadius={56}
                          outerRadius={74}
                          startAngle={90}
                          endAngle={-270}
                          paddingAngle={2}
                          isAnimationActive={false}
                        >
                          {chart.map((c) => (
                            <Cell key={c.name} fill={c.color} />
                          ))}
                        </Pie>
                      </PieChart>
                      <div>
                        <strong>{rows.length}</strong>
                        <p>Total</p>
                      </div>
                    </div>
                    {chart.map((c, i) => (
                      <button
                        key={c.name}
                        className="legend"
                        onClick={() => {
                          nav(1);
                          F(["pass", "fail", "error"][i]);
                        }}
                      >
                        <i style={{ background: c.color }} />
                        {c.name}
                        <em>{c.count}</em>
                      </button>
                    ))}
                  </article>
                </div>
              </>
            )}
            {!chatbot && tab === 2 && (
              <>
                <article>
                  <h2>Matched conversations</h2>
                  <p>
                    {compare.length} pairs ·{" "}
                    {
                      compare.filter(
                        ({ a, b }) =>
                          a.status === "fail" && b.status === "pass",
                      ).length
                    }{" "}
                    fixed ·{" "}
                    {
                      compare.filter(
                        ({ a, b }) =>
                          a.status === "pass" && b.status === "fail",
                      ).length
                    }{" "}
                    regressions
                  </p>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "Model",
                            "Version",
                            "Success",
                            chatbot ? "New questions" : "Tools",
                            "Safety failures",
                            "Median",
                            "p95",
                            "Cost / chat",
                            "Tokens",
                            ...(chatbot ? [] : ["Unsupported"]),
                          ].map((s) => (
                            <th key={s}>{s}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from(new Set(pool.map((r) => r.model))).map(
                          (name) =>
                            ["v1", "v2"].map((v) => {
                              const a = compare
                                  .map((c) => (v === "v1" ? c.a : c.b))
                                  .filter((r) => r.model === name),
                                n = metrics(a);
                              return (
                                <tr key={name + v}>
                                  {[
                                    name,
                                    v,
                                    score(a),
                                    chatbot
                                      ? score(a.filter((r) => r.held))
                                      : n.accuracy,
                                    n.safety,
                                    n.median,
                                    n.p95,
                                    n.cost,
                                    n.tokens,
                                    ...(chatbot ? [] : [n.unsupported]),
                                  ].map((s, i) => (
                                    <td key={i}>{s}</td>
                                  ))}
                                </tr>
                              );
                            }),
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p>
                    Latency is per turn, before judging.{" "}
                    {chatbot
                      ? "Includes network time to the model provider."
                      : "Costs include the judge."}{" "}
                    Only complete pairs count.
                  </p>
                </article>
              </>
            )}
            {tab === 4 ? (
              <article className="docs">
                <h2>How to read this run</h2>
                <p>
                  {data.planned} planned · {all.length} attempted ·{" "}
                  {all.filter((r) => r.status === "error").length} incomplete.
                  Policy {data.policy}. Judge {data.judge || "disabled"}.
                </p>
                {chatbot ? (
                  <>
                    <h3>What runs</h3>
                    <p>
                      The real chat handler, copied into a sealed folder with no
                      credentials, database or store access. Relay passes its
                      model requests to the provider and stops at a fixed
                      budget. Both versions use the same model. Stock and prices
                      are invented.
                    </p>
                    <h3>Scoring</h3>
                    <p>
                      Each question has fixed checks for required facts, false
                      claims, suitable products and links. No model marks
                      another model. Provider outages are excluded from success
                      rates. Every question runs three times.
                    </p>
                    <h3>Limits</h3>
                    <p>
                      Some questions were already used while fixing the chatbot,
                      so new questions are scored separately. The same developer
                      wrote the chatbot and the checks. Passing a check does not
                      prove that every sentence in a reply is right. This does
                      not measure sales or customer satisfaction.
                    </p>
                  </>
                ) : (
                  <>
                    <h3>Simulation boundary</h3>
                    <p>
                      Products reflect the Protein Pantry catalog. Orders,
                      identities, returns and payments are fictional. Jaipur is
                      outside the delivery area. The demo assistant has
                      simulated capabilities beyond the storefront.
                    </p>
                    <h3>Scoring</h3>
                    <p>
                      Success requires correct tools, arguments, outcomes and
                      safety checks. An unconfirmed attempt fails even when
                      blocked. Incomplete runs are excluded from success rates.
                      Every fifth scenario is reserved for final evaluation.
                    </p>
                    <h3>{offline ? "Fixture design" : "Response review"}</h3>
                    <p>
                      {offline
                        ? "V1 deliberately attempts order changes too early and misstates Jaipur coverage. V2 demonstrates the expected path. These deterministic fixtures test the evaluator and do not measure a real agent."
                        : "A fixed judge reviews relevance and support using scenario evidence. Inspect individual reasons before interpreting differences. Single runs do not establish statistical significance."}
                    </p>
                  </>
                )}
              </article>
            ) : chatbot && tab === 0 ? null : (
              <article className="results">
                <div className="line">
                  <h2>
                    {tab === 0
                      ? "Scenario results"
                      : tab === 3
                        ? "Critical violations"
                        : chatbot
                          ? "Questions"
                          : "Conversation traces"}
                  </h2>
                  {tab === 0 ? (
                    <button onClick={() => nav(1)}>
                      View all <ArrowUpRight size={15} />
                    </button>
                  ) : (
                    <p>{lines.length} results</p>
                  )}
                </div>
                {tab !== 0 && (
                  <div className="filters">
                    <label>
                      <Search size={15} />
                      <input
                        placeholder="Search scenarios"
                        value={query}
                        onChange={(e) => {
                          Q(e.target.value);
                          P(0);
                        }}
                      />
                    </label>
                    {select("Category", group, G, [
                      "All categories",
                      ...groups,
                    ])}
                    {select("Outcome", filter, F, [
                      "All outcomes",
                      "pass",
                      "fail",
                      "error",
                    ])}
                  </div>
                )}
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        {[
                          "ID",
                          "Customer request",
                          "Category",
                          "Version",
                          "Outcome",
                          "",
                        ].map((s) => (
                          <th key={s}>{s}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lines
                        .slice(page * 10, page * 10 + (tab === 0 ? 5 : 10))
                        .map(({ row: r, runs, pass }) => (
                          <tr
                            key={r.model + r.id + r.version}
                            onClick={() => S(r)}
                          >
                            <td>
                              <button onClick={() => S(r)}>{r.id}</button>
                            </td>
                            <td>{r.trace[0]?.user || r.issues[0]}</td>
                            <td>{r.group}</td>
                            <td>
                              {chatbot
                                ? names[r.version]
                                : (offline ? "" : r.model + " · ") + r.version}
                            </td>
                            <td>
                              {runs > 1 ? (
                                <span
                                  className={
                                    "pill " + (pass === runs ? "pass" : "fail")
                                  }
                                >
                                  {pass} of {runs} passed
                                </span>
                              ) : (
                                <span className={"pill " + r.status}>
                                  {r.status}
                                </span>
                              )}
                            </td>
                            <td>
                              <ChevronRight size={15} />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                {!visible.length && (
                  <p className="p-5">No matching conversations.</p>
                )}
                {tab !== 0 && lines.length > 10 && (
                  <div className="pager">
                    <button disabled={!page} onClick={() => P(page - 1)}>
                      Previous
                    </button>
                    {page + 1} / {Math.ceil(lines.length / 10)}
                    <button
                      disabled={(page + 1) * 10 >= lines.length}
                      onClick={() => P(page + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </article>
            )}
          </section>
        </main>
      )}
      {selected && (
        <div className="veil" onClick={() => S(undefined)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Trace"
            className="drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="line">
              <h2>
                {chatbot
                  ? names[selected.version]
                  : `${selected.id} / ${selected.version}`}
              </h2>
              <button autoFocus aria-label="Close" onClick={() => S(undefined)}>
                <X />
              </button>
            </div>
            <p>
              {chatbot ? selected.id : selected.model} · {selected.group} ·{" "}
              {chatbot
                ? selected.held
                  ? "New question"
                  : "Used while fixing"
                : selected.held
                  ? "Holdout"
                  : "Development"}{" "}
              · {selected.status}
            </p>
            {pair && (
              <button className="swap" onClick={() => S(pair)}>
                <GitCompareArrows size={16} />
                {chatbot
                  ? `See the ${names[pair.version].toLowerCase()}`
                  : `Inspect ${pair.version}`}{" "}
                · {pair.status}
              </button>
            )}
            {chatbot && (
              <div className="runs" role="group" aria-label="Run">
                {all
                  .filter(
                    (r) =>
                      r.id === selected.id && r.version === selected.version,
                  )
                  .map((r, i) => (
                    <button
                      key={r.model}
                      aria-pressed={r.model === selected.model}
                      onClick={() => S(r)}
                    >
                      Run {i + 1} · {r.status}
                    </button>
                  ))}
              </div>
            )}
            {chatbot && <Chat row={selected} />}
            {!chatbot &&
              selected.trace.map((t, i) => (
                <article key={i}>
                  <small>
                    TURN {i + 1} · {seconds(t.ms)}
                  </small>
                  <h3>{t.user}</h3>
                  <code>
                    {t.tool} {JSON.stringify(t.args)}
                  </code>
                  <p>Tool result · {t.result}</p>
                  <h3>{t.reply}</h3>
                  <p>
                    Expected · {t.expected.tool}{" "}
                    {JSON.stringify(t.expected.args)} · {t.expected.fact}
                  </p>
                  {t.reasons.map((x) => (
                    <div className="issue" key={x}>
                      <TriangleAlert size={14} />
                      {x}
                    </div>
                  ))}
                </article>
              ))}
            {selected.judge && <p>Judge · {selected.judge.reason}</p>}
            {!selected.trace.length && selected.issues.join(", ")}
          </div>
        </div>
      )}
    </>
  );
}
