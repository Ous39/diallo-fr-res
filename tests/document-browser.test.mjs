import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// Runs through tsx because the renderer uses the application's own imports.
test("R-07 documents share one ready browser, which restarts after a crash", () => {
  const run = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "--eval", `
    import { withPage } from "./server/services/receiptRenderer";
    void (async () => {
      const browser = () => withPage(async page => { await page.setContent("<p>ok</p>"); return page.browser(); });
      const [one, two] = await Promise.all([browser(), browser()]), three = await browser();
      const pagesLeft = (await one.pages()).length; await one.close();
      const four = await browser(); await four.close();
      console.log(JSON.stringify({ same: one === two && two === three, pagesLeft, restarted: four !== one }));
    })();`], { encoding: "utf8", timeout: 90_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim().split("\n").at(-1)), { same: true, pagesLeft: 1, restarted: true });
});
