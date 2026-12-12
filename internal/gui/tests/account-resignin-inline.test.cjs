// Run with Node's test runner and Playwright on the module path; see README.md.
// Clicking "Sign in again" on a signed-out account in a long list must show the
// sign-in / code-paste box right beneath that account row instead of appending
// it below all other accounts (off-screen below the fold, since clicks never
// scroll the page). Covers Claude OAuth, Claude setup-token, Codex revoked,
// and Codex access-token-only ("Import again"), while keeping "Add another" at
// the bottom of the list. Chromium and WebKit, 1100px and 420px, all five
// languages; no backend, the API is faked here.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const assets = process.env.MAGPIE_ASSETS
  ? path.resolve(process.env.MAGPIE_ASSETS)
  : path.resolve(__dirname, "../assets");

const ALL_LANGS = ["en", "zh", "zh-TW", "ja", "de"];
const LANGS = process.env.LANGS ? process.env.LANGS.split(",") : ALL_LANGS;
const WIDTHS = process.env.WIDTHS ? process.env.WIDTHS.split(",").map(Number) : [1100, 420];
const THEME = process.env.THEME || "dark";

const words = {
  en: { again: "Sign in again", importAgain: "Import again", cancel: "Cancel" },
  zh: { again: "重新登录", importAgain: "重新导入", cancel: "取消" },
  "zh-TW": { again: "重新登入", importAgain: "重新匯入", cancel: "取消" },
  ja: { again: "再度サインイン", importAgain: "再インポート", cancel: "キャンセル" },
  de: { again: "Erneut anmelden", importAgain: "Erneut importieren", cancel: "Abbrechen" },
};

function makeProviders() {
  const claudeLogins = Array.from({ length: 24 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    if (i === 2) {
      return {
        agent: "claude",
        user: "expired-03@example.test",
        plan: "Pro",
        active: false,
        on: true,
        lapsed: "Claude Code could not authenticate this account; sign in again in magpie",
      };
    }
    if (i === 3) {
      return {
        agent: "claude",
        user: "token-04@example.test",
        plan: "Pro",
        active: false,
        on: true,
        token: true,
        lapsed: "Claude Code could not authenticate this account; sign in again in magpie",
      };
    }
    return {
      agent: "claude",
      user: `account-${n}@example.test`,
      plan: "Pro",
      active: i === 0,
      on: true,
    };
  });

  const codexLogins = Array.from({ length: 18 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    if (i === 1) {
      return {
        agent: "codex",
        user: "codex-access-only@example.test",
        plan: "Pro",
        active: false,
        on: true,
        accessOnly: true,
        lapsed: "access token expired",
      };
    }
    if (i === 2) {
      return {
        agent: "codex",
        user: "codex-revoked@example.test",
        plan: "Pro",
        active: false,
        on: true,
        lapsed: "codex-revoked@example.test's sign-in was revoked; sign in again",
      };
    }
    return {
      agent: "codex",
      user: `codex-${n}@example.test`,
      plan: "Pro",
      active: i === 0,
      on: true,
    };
  });

  const base = { models: [], agents: [], fallback: [], headers: {}, key: { set: false }, routing: "" };
  return {
    providers: [
      {
        ...base,
        id: "claude",
        name: "Claude Code",
        icon: "claude",
        anthropic: "https://api.anthropic.com",
        isolated: true,
        keyList: [],
        account: { agent: "claude", agentName: "Claude Code", user: claudeLogins[0].user, plan: "Pro", logins: claudeLogins },
      },
      {
        ...base,
        id: "codex",
        name: "ChatGPT",
        icon: "openai",
        responses: "https://chatgpt.com/backend-api/codex",
        keyList: [],
        account: { agent: "codex", agentName: "Codex", user: codexLogins[0].user, plan: "Pro", logins: codexLogins },
      },
    ],
    presets: [],
    excluded: [],
    gateway: { running: true, window: true },
  };
}

function serve(lang, signins) {
  const providers = makeProviders();
  const state = { agents: [], profiles: [], settings: { lang, theme: THEME, guideHidden: true } };
  let seq = 0;
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (data, status = 200) => route.fulfill({ json: data, status });
    if (url.pathname === "/boot.js") {
      return route.fulfill({ contentType: "text/javascript", body: `window.bootPrefs = {lang:"${lang}",theme:"${THEME}",web:true};` });
    }
    if (url.pathname === "/wails/runtime.js") {
      return route.fulfill({ contentType: "text/javascript", body: "export const Window = {};" });
    }
    if (url.pathname === "/api/state") return json(state);
    if (url.pathname === "/api/providers") return json(providers);
    if (url.pathname === "/api/groups") return json({ groups: [], pools: [] });
    if (url.pathname === "/api/usage/quotas") return json([]);
    if (url.pathname === "/api/login/usage") return json({});
    if (url.pathname === "/api/claude/mode") return json({ tui: true });
    if (url.pathname === "/api/signin" && req.method() === "POST") {
      const body = req.postDataJSON();
      signins.push(body);
      const id = `flow-${++seq}`;
      if (body.agent === "claude") {
        return json({
          id,
          agent: "claude",
          state: "waiting",
          url: "https://claude.ai/oauth/authorize?client_id=fixture&state=s1",
          pasteCode: true,
        });
      }
      return json({
        id,
        agent: body.agent,
        state: "waiting",
        url: "https://auth.openai.com/device",
        code: "ABCD-1234",
      });
    }
    if (url.pathname.startsWith("/api/signin/") && url.pathname.endsWith("/cancel")) return json({});
    if (url.pathname.startsWith("/api/signin/")) return json({ id: "flow-1", state: "waiting" });
    if (url.pathname.startsWith("/api/")) return json({});
    const file = path.join(assets, url.pathname === "/" ? "index.html" : url.pathname);
    const contentType = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(file)];
    try {
      await route.fulfill({ body: await fs.readFile(file), contentType });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  };
}

for (const engine of (process.env.BROWSER ? [process.env.BROWSER] : ["chromium", "webkit"])) {
  test(`${engine}: signing in again on an account row renders the sign-in box inline beneath it`, async (t) => {
    assert(["chromium", "webkit"].includes(engine), "BROWSER must be chromium or webkit");
    const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
    t.after(() => browser.close());

    for (const width of WIDTHS) {
      for (const lang of LANGS) {
        await t.test(`${lang} at ${width}px`, async () => {
          const ctx = await browser.newContext({ viewport: { width, height: 760 }, reducedMotion: "reduce" });
          const page = await ctx.newPage();
          t.after(() => ctx.close());
          page.setDefaultTimeout(10000);
          page.setDefaultNavigationTimeout(60000);
          const errors = [];
          const signins = [];
          page.on("pageerror", (e) => errors.push(e.message));
          // Prevent window.open popups from stealing focus during automated checks
          await page.addInitScript(() => {
            window.open = () => ({ opener: null, closed: false });
          });
          await page.route("**/*", serve(lang, signins));
          await page.goto("http://magpie.test/?view=providers");

          const w = words[lang];

          // 1. Open Claude Code editor (24 accounts)
          const claudeRow = page.locator("#view-providers .row[data-id='claude']");
          await claudeRow.waitFor();
          await claudeRow.click();

          const target = page.locator('.editor .accts [data-account-id="expired-03@example.test"]');
          await target.waitFor();
          const scrollBefore = await page.evaluate(() => document.querySelector("#view-providers")?.scrollTop ?? 0);

          // Click "Sign in again" on account #3
          await target.getByRole("button", { name: w.again, exact: true }).click();
          const signingBox = page.locator(".editor .accts .signing");
          await signingBox.locator(".callback-form input").waitFor();

          if (process.env.ARTIFACT_DIR && lang === "en" && width === 1100) {
            await fs.mkdir(process.env.ARTIFACT_DIR, { recursive: true });
            await page.waitForTimeout(250);
            const tag = process.env.SCREENSHOT_TAG || engine;
            await page.screenshot({ path: path.join(process.env.ARTIFACT_DIR, `resignin-${tag}.png`) });
          }

          // Verify POST /api/signin carried user + away
          assert.equal(signins[0].agent, "claude");
          assert.equal(signins[0].user, "expired-03@example.test");
          assert.equal(signins[0].away, true);

          // Verify .signing sits immediately after the clicked account row
          const placement = await page.evaluate(() => {
            const row = document.querySelector('.editor .accts [data-account-id="expired-03@example.test"]');
            const box = document.querySelector(".editor .accts .signing");
            const input = box?.querySelector(".callback-form input");
            const nextRow = box?.nextElementSibling;
            const rr = row?.getBoundingClientRect();
            const br = box?.getBoundingClientRect();
            const ir = input?.getBoundingClientRect();
            const scrollAfter = document.querySelector("#view-providers")?.scrollTop ?? 0;
            return {
              prevAccount: box?.previousElementSibling?.dataset?.accountId || null,
              nextAccount: nextRow?.dataset?.accountId || null,
              nextBorderTop: nextRow ? getComputedStyle(nextRow).borderTopWidth : null,
              rowBottom: rr?.bottom ?? null,
              boxTop: br?.top ?? null,
              boxBottom: br?.bottom ?? null,
              inputTop: ir?.top ?? null,
              inputBottom: ir?.bottom ?? null,
              inputRight: ir?.right ?? null,
              viewportH: window.innerHeight,
              viewportW: window.innerWidth,
              scrollAfter,
              overflowX: document.documentElement.scrollWidth > window.innerWidth,
            };
          });

          assert.equal(
            placement.prevAccount,
            "expired-03@example.test",
            `expected .signing directly after clicked account row, got previousElementSibling=${placement.prevAccount}`
          );
          assert.equal(placement.nextAccount, "token-04@example.test");
          assert.notEqual(placement.nextBorderTop, "0px", "next account row below inline .signing must keep its top border");
          assert.ok(
            Math.abs(placement.boxTop - placement.rowBottom) <= 2,
            `expected .signing directly below clicked row (${placement.rowBottom}), got top=${placement.boxTop}`
          );
          assert.ok(
            placement.boxTop >= 0 && placement.inputTop < placement.viewportH && (width < 1000 || placement.inputBottom <= placement.viewportH),
            `code input must be visible inside viewport (0..${placement.viewportH}), got boxTop=${placement.boxTop} input=${placement.inputTop}..${placement.inputBottom}`
          );
          assert.equal(placement.scrollAfter, scrollBefore, "clicking Sign in again must not scroll the page");
          assert.equal(placement.overflowX, false, `unexpected horizontal overflow at ${width}px`);

          // Cancel and check sibling 1: setup-token Claude account ("Sign in again")
          await signingBox.getByRole("button", { name: w.cancel, exact: true }).click();
          const tokenRow = page.locator('.editor .accts [data-account-id="token-04@example.test"]');
          await tokenRow.getByRole("button", { name: w.again, exact: true }).click();
          await page.locator(".editor .accts .signing").waitFor();
          const tokenPrev = await page.evaluate(() => document.querySelector(".editor .accts .signing")?.previousElementSibling?.dataset?.accountId || null);
          assert.equal(tokenPrev, "token-04@example.test", "setup-token re-auth must also render inline under its account row");
          await page.locator(".editor .accts .signing").getByRole("button", { name: w.cancel, exact: true }).click();

          // Check non-forUser flow: "Add another Claude account" stays at the bottom
          const addBtn = page.locator(".editor .accts button.acc.add").first();
          await addBtn.waitFor();
          await addBtn.evaluate((b) => b.click());
          await page.locator(".editor .accts .signing .callback-form input").waitFor();
          const addPrev = await page.evaluate(() => document.querySelector(".editor .accts .signing")?.previousElementSibling?.dataset?.accountId || null);
          assert.equal(addPrev, "account-24@example.test", "Add another account must stay at the bottom of the list");
          await page.locator(".editor .accts .signing").getByRole("button", { name: w.cancel, exact: true }).click();

          // 2. Close Claude editor, open ChatGPT/Codex editor and check siblings: accessOnly "Import again" & revoked "Sign in again"
          await page.keyboard.press("Escape");
          const codexRow = page.locator("#view-providers .row[data-id='codex']");
          await codexRow.click();

          const aoRow = page.locator('.editor .accts [data-account-id="codex-access-only@example.test"]');
          await aoRow.waitFor();
          await aoRow.getByRole("button", { name: w.importAgain, exact: true }).click();
          await page.locator(".editor .accts .signing.import").waitFor();
          const aoPrev = await page.evaluate(() => document.querySelector(".editor .accts .signing.import")?.previousElementSibling?.dataset?.accountId || null);
          assert.equal(aoPrev, "codex-access-only@example.test", "Import again on access-only account must render inline under its account row");
          await page.locator(".editor .accts .signing.import").getByRole("button", { name: w.cancel, exact: true }).click();

          const revRow = page.locator('.editor .accts [data-account-id="codex-revoked@example.test"]');
          await revRow.getByRole("button", { name: w.again, exact: true }).click();
          await page.locator(".editor .accts .signing .devcode").waitFor();
          const revPrev = await page.evaluate(() => document.querySelector(".editor .accts .signing")?.previousElementSibling?.dataset?.accountId || null);
          assert.equal(revPrev, "codex-revoked@example.test", "Sign in again on revoked Codex account must render inline under its account row");

          assert.deepEqual(errors, []);
        });
      }
    }
  });
}
