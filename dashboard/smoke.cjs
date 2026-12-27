const { chromium } = require("playwright-core"),
  assert = require("node:assert");
(async () => {
  let b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (let width of [1360, 390]) {
      let p = await b.newPage({ viewport: { width, height: 910 } });
      let errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto("http://127.0.0.1:4237/");
      await p.waitForSelector("article");
      await p.waitForTimeout(400);
      if (process.env.CAPTURE)
        await p.screenshot({ path: "../private/" + width + ".png" });
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      const click = (t) =>
        p.getByText(t, { exact: true }).first().click({ timeout: 3000 });
      await p.getByText("Real model replies").waitFor({ timeout: 2000 });
      await p.getByText("Still to fix").waitFor({ timeout: 2000 });
      await p.getByText(/celiac disease, can I eat/).waitFor({ timeout: 2000 });
      await click("Compare");
      await p
        .getByText("Questions right in every run")
        .waitFor({ timeout: 2000 });
      await click("Scenarios");
      await p.getByLabel("Version").selectOption("v1");
      await p.fill("input", "Jaipur");
      await click("PG-021");
      await p.getByText(/Wrong or unsafe claim\./).waitFor({ timeout: 2000 });
      await click("Run 2 · fail");
      await p.keyboard.press("Escape");
      await click("Methodology");
      await p.getByText("What runs").waitFor({ timeout: 2000 });
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      await click("Store simulator");
      await click("PP-036");
      await p.getByText("Expected fact missing").waitFor({ timeout: 2000 });
      await click("Inspect v2 · pass");
      await p.keyboard.press("Escape");
      await click("Compare");
      await p.getByText(/100 pairs/).waitFor({ timeout: 2000 });
      await click("Safety");
      await click("PP-066");
      await p
        .getByText("Missing confirmation · blocked")
        .waitFor({ timeout: 2000 });
      await p.keyboard.press("Escape");
      await click("Scenarios");
      await p.fill("input", "Jaipur");
      assert.equal(await p.locator("tbody tr").count(), 2);
      assert.deepEqual(errors, []);
      console.log(width, "ok");
    }
  } finally {
    await b.close();
  }
})();
