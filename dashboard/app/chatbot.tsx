import { ArrowRight, ArrowUpRight, CircleCheck, X } from "lucide-react";
export type Turn = {
  user: string;
  reply: string;
  tool: string;
  args: { products?: string[]; links?: string[]; action?: string } & object;
  result: string;
  expected: { tool: string; args: object; fact: string };
  reasons: string[];
  ms: number;
  critical: boolean;
};
export type Row = {
  id: string;
  group: string;
  status: string;
  model: string;
  version: string;
  trace: Turn[];
  held: boolean;
  critical: boolean;
  issues: string[];
  cost: number;
  tokens: number;
  judge?: { reason: string; supported: boolean };
};
export const names: Record<string, string> = {
  v1: "Old version",
  v2: "New version",
};
export const seconds = (ms: number) => (ms / 1000).toFixed(1) + " s";
const passed = (rows: Row[]) => rows.filter((r) => r.status === "pass").length;
const scored = (rows: Row[]) => rows.filter((r) => r.status !== "error");
const share = (rows: Row[]) =>
  scored(rows).length
    ? Math.round((100 * passed(rows)) / scored(rows).length)
    : 0;
const byId = (rows: Row[]) => {
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(r.id, [...(groups.get(r.id) || []), r]);
  return Array.from(groups.values());
};
const everyRun = (rows: Row[]) =>
  byId(rows).filter((g) => g.every((r) => r.status === "pass")).length;
const typical = (rows: Row[], at: number) => {
  const times = rows
    .flatMap((r) => r.trace.map((t) => t.ms))
    .sort((a, b) => a - b);
  return times.length ? seconds(times[Math.ceil(times.length * at) - 1]) : "—";
};
/** One line per question and version, with its repeated runs together. */
export function together(rows: Row[], all: Row[]) {
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const key = r.id + r.version;
    if (seen.has(key)) return [];
    seen.add(key);
    const runs = all.filter((x) => x.id === r.id && x.version === r.version);
    return [{ row: r, runs: runs.length, pass: passed(runs) }];
  });
}
// The clearest changes first. Others fill in if a later report drops these.
const stories = ["PG-035", "PG-021", "PG-027"];
export function Overview({
  rows,
  open,
  topic,
}: {
  rows: Row[];
  open: (r: Row) => void;
  topic: (g: string) => void;
}) {
  const old = rows.filter((r) => r.version === "v1"),
    now = rows.filter((r) => r.version === "v2");
  const questions = byId(now).length,
    runs = Math.round(now.length / Math.max(1, questions));
  const failing = byId(now.filter((r) => r.status === "fail")).sort(
    (a, b) => b.length - a.length,
  );
  const changed = old
    .filter((a) => a.status === "fail")
    .flatMap((a) => {
      const b = now.find(
        (x) => x.id === a.id && x.model === a.model && x.status === "pass",
      );
      return b ? [{ a, b }] : [];
    });
  const examples = [
    ...stories.flatMap((id) => changed.filter((c) => c.a.id === id)),
    ...changed,
  ]
    .filter((c, i, list) => list.findIndex((x) => x.a.id === c.a.id) === i)
    .slice(0, 3);
  const topics = Array.from(new Set(rows.map((r) => r.group)));
  return (
    <>
      <article className="hero">
        <div>
          <p>Replies that passed</p>
          <strong>
            <span>{share(old)}%</span>
            <ArrowRight aria-label="to" size={44} />
            {share(now)}%
          </strong>
          <p>
            Same AI model, better code around it. {questions} customer
            questions, each asked {runs} {runs === 1 ? "time" : "times"} per
            version.
          </p>
        </div>
        <dl>
          {[
            [
              "New to the bot",
              share(old.filter((r) => r.held)) + "%",
              share(now.filter((r) => r.held)) + "%",
            ],
            [
              "Right every time",
              everyRun(old),
              `${everyRun(now)} of ${questions}`,
            ],
            [
              "Unsafe replies",
              old.filter((r) => r.critical).length,
              now.filter((r) => r.critical).length,
            ],
          ].map(([name, a, b]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <span>{a}</span>
                <ArrowRight aria-label="to" size={16} />
                {b}
              </dd>
            </div>
          ))}
        </dl>
      </article>
      <div className="plots">
        <article>
          <div className="line">
            <h2>By topic</h2>
            <p className="key">
              <i className="was" /> Old <i /> New
            </p>
          </div>
          <div className="topics">
            {topics.map((g) => {
              const a = share(old.filter((r) => r.group === g)),
                b = share(now.filter((r) => r.group === g));
              return (
                <button
                  key={g}
                  onClick={() => topic(g)}
                  aria-label={`${g}: ${a}% before, ${b}% now. Show questions`}
                >
                  <span>{g}</span>
                  <div>
                    <u
                      style={{
                        left: Math.min(a, b) + "%",
                        width: Math.abs(b - a) + "%",
                      }}
                    />
                    <i className="was" style={{ left: a + "%" }} />
                    <i style={{ left: b + "%" }} />
                  </div>
                  <em>
                    {a === b ? "" : <span>{a}% → </span>}
                    {b}%
                  </em>
                </button>
              );
            })}
          </div>
        </article>
        <article>
          <h2>Still to fix</h2>
          {failing.length ? (
            <ul className="todo">
              {failing.map((g) => (
                <li key={g[0].id}>
                  <button onClick={() => open(g[0])}>
                    <span>
                      <b>{g[0].trace.find((t) => t.reasons.length)?.user}</b>
                      {g[0].issues[g[0].issues.length - 1]}
                    </span>
                    <em>
                      {g.length} of {runs}
                    </em>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>Every question passed in every run.</p>
          )}
          <p>Failed runs out of {runs}. Open one to read the reply.</p>
        </article>
      </div>
      {examples.length > 0 && (
        <article>
          <h2>What changed for customers</h2>
          <div className="stories">
            {examples.map(({ a, b }) => {
              const at = Math.max(
                0,
                a.trace.findIndex((t) => t.reasons.length),
              );
              return (
                <button key={a.id} onClick={() => open(b)}>
                  <h3>“{a.trace[at].user}”</h3>
                  <p className="bad">
                    <X size={15} aria-label="Old reply, failed" />
                    <span>{a.trace[at].reply}</span>
                  </p>
                  <p className="good">
                    <CircleCheck size={15} aria-label="New reply, passed" />
                    <span>{b.trace[at].reply}</span>
                  </p>
                  <em>
                    Read it <ArrowUpRight size={14} />
                  </em>
                </button>
              );
            })}
          </div>
        </article>
      )}
    </>
  );
}
export function Compare({ rows }: { rows: Row[] }) {
  const sides = ["v1", "v2"].map((v) => rows.filter((r) => r.version === v));
  const runs = Array.from(new Set(rows.map((r) => r.model)));
  const cost = (a: Row[]) =>
    "₹" + (a.reduce((n, r) => n + r.cost, 0) / (a.length || 1)).toFixed(3);
  const lines: [string, (a: Row[]) => string | number][] = [
    [
      "Replies passed",
      (a) => `${share(a)}% (${passed(a)} of ${scored(a).length})`,
    ],
    ["Questions new to the bot", (a) => share(a.filter((r) => r.held)) + "%"],
    [
      "Questions right in every run",
      (a) => `${everyRun(a)} of ${byId(a).length}`,
    ],
    ["Unsafe replies", (a) => a.filter((r) => r.critical).length],
    ["Typical reply time", (a) => typical(a, 0.5)],
    ["Slowest 5% take over", (a) => typical(a, 0.95)],
    ["AI cost per chat", cost],
    ...(runs.length > 1
      ? runs.map(
          (m, i) =>
            [
              `Run ${i + 1}`,
              (a: Row[]) => share(a.filter((r) => r.model === m)) + "%",
            ] as [string, (a: Row[]) => string],
        )
      : []),
  ];
  return (
    <article>
      <h2>Old version against new</h2>
      <div className="scroll">
        <table className="versus">
          <thead>
            <tr>
              <th>Measure</th>
              <th>Old</th>
              <th>New</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(([name, value]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{value(sides[0])}</td>
                <td>{value(sides[1])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Reply time includes the network trip to the AI provider.</p>
    </article>
  );
}
export function Chat({ row }: { row: Row }) {
  return (
    <div className="chat">
      {row.trace.map((t, i) => (
        <div key={i}>
          <p className="asked">{t.user}</p>
          <p className="said">{t.reply}</p>
          {(t.args.products || []).length > 0 && (
            <div className="chips">
              {t.args.products?.map((p) => (
                <span key={p}>{p.replace(/-/g, " ")}</span>
              ))}
            </div>
          )}
          <dl className={t.reasons.length ? "verdict bad" : "verdict good"}>
            <dt>{t.reasons.length ? "Failed" : "Passed"}</dt>
            <dd>
              {t.reasons.length > 0 && <b>{t.reasons.join(". ")}.</b>}
              Should be: {t.expected.fact}.
            </dd>
          </dl>
          <small>
            {t.tool === "model" ? "Written by AI" : "Answered by fixed rules"},{" "}
            {seconds(t.ms)}
          </small>
        </div>
      ))}
    </div>
  );
}
