// Checks the private live view with made-up totals. Needs dashboard/out served on 4237.
const { chromium } = require("playwright-core"),
  assert = require("node:assert");
(async () => {
  const fields =
    "messages ms ai rules ai_failed errors slow limited unanswered not_helpful allergy recommended cost_micros track_found track_missing track_errors".split(
      " ",
    );
  const days = Array.from({ length: 30 }, (_, i) => ({
    day: new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
    ...Object.fromEntries(fields.map((f) => [f, 0])),
    messages: 20 + ((i * 37) % 60),
    ms: 40000,
    ai: 15,
    unanswered: 1,
    ai_failed: i === 29 ? 2 : 0,
  }));
  const body = {
    updated: "2026-12-30T10:00:00+05:30",
    days,
    spentUsd: 9,
    questions: [
      {
        day: "2026-12-30",
        reason: "unanswered",
        question: "Do you sell gift hampers?",
      },
    ],
  };
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const width of [1360, 390]) {
      const p = await b.newPage({ viewport: { width, height: 910 } });
      await p.route("**/live.json", (r) => r.fulfill({ json: body }));
      await p.goto("http://127.0.0.1:4237/#live");
      await p.getByText("Messages per day").waitFor({ timeout: 5000 });
      await p.getByText(/AI service failed 2 times/).waitFor({ timeout: 2000 });
      await p.getByText(/monthly limit\./).waitFor({ timeout: 2000 });
      await p.getByLabel("Period").selectOption("30");
      assert.equal(await p.locator(".columns > div").count(), 30);
      await p.locator(".columns > div").nth(29).hover();
      if (process.env.CAPTURE)
        await p.screenshot({
          path: `../private/live-${width}.png`,
          fullPage: true,
        });
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      await p.getByText("Protein GPT", { exact: true }).first().click();
      await p.getByText("Real model replies").waitFor({ timeout: 2000 });
      // On the public site only totals are available, so no customer wording may appear.
      const open = await b.newPage();
      const { questions, ...totals } = body;
      assert(questions.length);
      await open.route("**/live.json", (r) => r.fulfill({ status: 404 }));
      await open.route("**/api/chat-stats", (r) =>
        r.fulfill({
          json: totals,
          headers: { "access-control-allow-origin": "*" },
        }),
      );
      await open.goto("http://127.0.0.1:4237/#live");
      await open.getByText("Messages per day").waitFor({ timeout: 5000 });
      assert.equal(await open.getByText("Questions to improve").count(), 0);
      console.log(width, "live ok");
    }
  } finally {
    await b.close();
  }
})();
