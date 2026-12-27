"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Lock,
  MessageCircleQuestion,
  TriangleAlert,
  Wallet,
} from "lucide-react";
type Day = { day: string } & Record<string, number>;
type Live = {
  updated: string;
  days: Day[];
  spentUsd: number;
  capUsd?: number;
  // Customers' words come only from the private local server.
  questions?: { day: string; reason: string; question: string }[];
};
const PUBLIC = "https://pp-chatbot-preview.vercel.app/api/chat-stats";
const read = (url: string) =>
  fetch(url, { cache: "no-store" }).then((r) =>
    r.ok ? (r.json() as Promise<Live>) : Promise.reject(),
  );
const load = () =>
  ["127.0.0.1", "localhost"].includes(location.hostname)
    ? read("./live.json").catch(() => read(PUBLIC))
    : read(PUBLIC);
const pct = (n: number, d: number) =>
  d ? +((100 * n) / d).toFixed(1) + "%" : "—";
const label = (day: string) =>
  new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
export function LiveView() {
  const [data, setData] = useState<Live>(),
    [failed, setFailed] = useState(false),
    [range, setRange] = useState(7);
  useEffect(() => {
    let stopped = false;
    const refresh = () =>
      load()
        .then((d) => {
          if (stopped) return;
          setData(d);
          setFailed(false);
        })
        .catch(() => !stopped && setFailed(true));
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
  const CAP = data?.capUsd || 10;
  const days = data?.days.slice(-range) || [];
  const sum = (field: string) => days.reduce((n, d) => n + d[field], 0);
  const messages = sum("messages"),
    replies = messages - sum("errors"),
    most = Math.max(...days.map((d) => d.messages), 1);
  const alerts = !data
    ? []
    : [
        sum("errors") > 0 &&
          sum("errors") / messages > 0.02 &&
          `${sum("errors")} messages got an error instead of a reply.`,
        sum("ai_failed") > 0 &&
          `The AI service failed ${sum("ai_failed")} times, so basic answers were used. Check the OpenRouter key and credits.`,
        sum("track_errors") > 0 &&
          `Order tracking failed ${sum("track_errors")} times. Check the Shopify token.`,
        data.spentUsd >= CAP * 0.8 &&
          `AI spend is at ${pct(data.spentUsd, CAP)} of the $${CAP} monthly limit.`,
        messages >= 20 &&
          sum("unanswered") / messages > 0.1 &&
          `${pct(sum("unanswered"), messages)} of messages had no answer.`,
      ].filter(Boolean);
  return (
    <main>
      <header>
        <span>Protein GPT</span>
        <ChevronRight size={14} />
        Live chats
      </header>
      <section>
        <div className="heading">
          <div>
            <h1>What is Protein GPT doing now?</h1>
            <p>
              {data
                ? "Updated " +
                  new Date(data.updated).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                  }) +
                  " · refreshes every 30 seconds"
                : failed
                  ? "Could not load"
                  : "Loading live totals…"}
            </p>
          </div>
          <label className="select">
            <select
              aria-label="Period"
              value={range}
              onChange={(e) => setRange(Number(e.target.value))}
            >
              <option value={1}>Today</option>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
            <ChevronDown size={14} />
          </label>
        </div>
        <div className="note live">
          <Lock size={16} />
          <span>
            Anonymous totals, with no messages or customer details. They include
            preview and test chats. Days follow India time.
            {data?.questions && " Questions below show on this computer only."}
          </span>
        </div>
        {failed && (
          <div className="note" role="alert">
            <TriangleAlert size={16} />
            Could not refresh the totals.{" "}
            {data && "The numbers below may be out of date."}
          </div>
        )}
        {alerts.map((text) => (
          <div className="note" role="status" key={String(text)}>
            <TriangleAlert size={16} />
            {text}
          </div>
        ))}
        {data && (
          <>
            <div className="stats">
              {[
                [
                  "Messages",
                  messages,
                  messages
                    ? (sum("ms") / messages / 1000).toFixed(1) +
                      " s average reply"
                    : "None yet",
                  Activity,
                ],
                [
                  "Answered",
                  pct(replies - sum("unanswered"), messages),
                  sum("unanswered") + " without an answer",
                  CircleCheck,
                ],
                [
                  "Not helpful",
                  sum("not_helpful"),
                  "Customers who tapped No",
                  MessageCircleQuestion,
                ],
                [
                  "AI spend this month",
                  data.spentUsd > 0 && data.spentUsd < 0.01
                    ? "<$0.01"
                    : "$" + data.spentUsd.toFixed(2),
                  `Of a $${CAP} limit`,
                  Wallet,
                ],
              ].map(([name, value, detail, Icon]: any) => (
                <article key={name}>
                  <div className="line">
                    {name}
                    <Icon size={17} color="#798395" />
                  </div>
                  <strong>{value}</strong>
                  <p>{detail}</p>
                </article>
              ))}
            </div>
            <div className="plots">
              <article>
                <div className="line">
                  <h2>Messages per day</h2>
                  <p>
                    Busiest day: {Math.max(0, ...days.map((d) => d.messages))}
                  </p>
                </div>
                <div className="columns">
                  {days.map((d, i) => (
                    <div
                      key={d.day}
                      tabIndex={0}
                      aria-label={`${label(d.day)}: ${d.messages} messages, ${d.unanswered} without an answer, ${d.errors} errors`}
                    >
                      <span role="presentation">
                        <b>{d.messages} messages</b>
                        {label(d.day)}
                        <br />
                        {d.unanswered} unanswered · {d.errors} errors
                      </span>
                      <i style={{ height: (225 * d.messages) / most }} />
                      <small>
                        {range < 30 || i % 5 === 4 ? label(d.day) : ""}
                      </small>
                    </div>
                  ))}
                </div>
              </article>
              <article>
                <h2>What happened</h2>
                <table className="facts">
                  <tbody>
                    {[
                      ["Answered by AI", sum("ai")],
                      ["Answered by fixed rules", sum("rules")],
                      ["Product recommended", sum("recommended")],
                      ["Allergy replies", sum("allergy")],
                      ["Slower than 6 seconds", sum("slow")],
                      ["Errors", sum("errors")],
                      ["Blocked for too many messages", sum("limited")],
                      ["Orders found", sum("track_found")],
                      ["Order details not matched", sum("track_missing")],
                    ].map(([name, value]) => (
                      <tr key={name}>
                        <td>{name}</td>
                        <td>{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </article>
            </div>
            {data.questions && (
              <article>
                <h2>Questions to improve</h2>
                <p>
                  Recent questions the bot could not answer or a customer marked
                  not helpful. Contact and health details are left out.
                </p>
                {data.questions.length ? (
                  <table className="facts">
                    <tbody>
                      {data.questions.map((q, i) => (
                        <tr key={i}>
                          <td>{q.question}</td>
                          <td>
                            {q.reason} · {label(q.day)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>None saved in the last 30 days.</p>
                )}
              </article>
            )}
          </>
        )}
      </section>
    </main>
  );
}
