import { randomBytes, randomUUID } from "node:crypto";

import { expect, test, type APIRequestContext, type Locator, type Page, type Route } from "@playwright/test";

const question = "When should we hold the neighborhood book swap?";
const choices = ["Saturday morning", "Sunday afternoon"];
const voteFailure = "We couldn't confirm your vote. Try again.";
const storageWarning = "Allow this browser to save site data to vote.";

async function publish(request: APIRequestContext) {
  const id = randomUUID();
  const response = await request.post("/api/polls", {
    headers: { "X-Publish-Key": randomBytes(32).toString("hex") },
    data: { share_id: id, question, options: choices },
  });
  expect(response.status()).toBe(201);
  return { path: "/p/" + id, apiPath: "/api/polls/" + id };
}

function submit(page: Page) {
  return page.getByRole("button", { name: "Submit vote" });
}

function ballot(page: Page) {
  return page.getByRole("group", { name: "Choose one option.", exact: true });
}

async function expectTarget(target: Locator) {
  const bounds = await target.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
}

async function expectReceipt(page: Page, choice: string, total: string) {
  const receipt = page.getByRole("status").filter({ hasText: "Your vote is counted." });
  await expect(receipt).toHaveText("Your vote is counted. You chose " + choice + ".");
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(submit(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ballot", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Current tally" }).getByText(total, { exact: true })).toBeVisible();
}

test("the ballot supports keyboard selection, validation, and a pending vote", async ({ page, request }) => {
  const { path, apiPath } = await publish(request);
  let pending: Route | undefined;
  let submissions = 0;
  await page.route("**" + apiPath + "/votes", (route) => { pending = route; submissions++; });
  await page.goto(path);

  const group = ballot(page);
  const [first, second] = choices.map((name) => group.getByRole("radio", { name }));
  await expect(submit(page)).toBeEnabled();
  await expectTarget(first);
  await expectTarget(second);
  await expectTarget(submit(page));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()?.width);

  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  expect(await first.evaluate((radio) => {
    const styles = [radio, radio.closest("label")!].map((element) => getComputedStyle(element));
    return styles.some((style) => style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0);
  })).toBe(true);
  await page.keyboard.press("Tab");
  await expect(submit(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(group.getByRole("alert")).toHaveText("Choose an option to vote.");
  await expect(first).toBeFocused();
  expect(submissions).toBe(0);

  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(first).not.toBeChecked();
  await expect(second).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(submit(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const submitting = page.getByRole("button", { name: "Submitting vote…" });
  await expect(submitting).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect.poll(() => submissions).toBe(1);
  await pending!.continue();
  await expectReceipt(page, choices[1], "1 vote");
});

test("a reopened poll preserves its profile's choice and a separate profile can vote", async ({ page, context, browser, baseURL, request }) => {
  const { path, apiPath } = await publish(request);
  await page.goto(path);
  await page.getByRole("radio", { name: choices[0] }).click();
  await submit(page).click();
  await expectReceipt(page, choices[0], "1 vote");

  await page.reload();
  await expectReceipt(page, choices[0], "1 vote");
  const tab = await context.newPage();
  await tab.goto(path);
  await expectReceipt(tab, choices[0], "1 vote");
  await tab.goto(path.slice(0, 3) + path.slice(3).toUpperCase());
  await expectReceipt(tab, choices[0], "1 vote");
  await tab.close();
  const reopened = await context.newPage();
  await reopened.goto(path);
  await expectReceipt(reopened, choices[0], "1 vote");

  const other = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  try {
    const viewer = await other.newPage();
    await viewer.goto(path);
    await expect(viewer.getByText("Your vote is counted", { exact: false })).toHaveCount(0);
    await viewer.getByRole("radio", { name: choices[1] }).click();
    await submit(viewer).click();
    await expectReceipt(viewer, choices[1], "2 votes");
    await reopened.reload();
    await expectReceipt(reopened, choices[0], "2 votes");
    const snapshot = await request.get(apiPath);
    expect(await snapshot.json()).toEqual({
      question, revision: 3, options: choices.map((label) => ({ id: expect.any(String), label, count: 1 })),
    });
  } finally {
    await other.close();
  }
});

test("two first tabs use one marker and display the winning choice", async ({ page, context, request }) => {
  const { path, apiPath } = await publish(request);
  const tab = await context.newPage();
  const markers: string[] = [];
  const pending: Route[] = [];
  await context.route("**" + apiPath + "/me", (route) => {
    markers.push(route.request().headers()["x-vote-marker"]);
    return route.continue();
  });
  await context.route("**" + apiPath + "/votes", (route) => { pending.push(route); });

  await Promise.all([page.goto(path), tab.goto(path)]);
  await Promise.all([page, tab].map((view, index) => view.getByRole("radio", { name: choices[index] }).click()));
  expect(markers).toHaveLength(2);
  expect(markers[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(markers[1]).toBe(markers[0]);
  await Promise.all([submit(page).click(), submit(tab).click()]);
  await expect.poll(() => pending.length).toBe(2);
  expect(pending.map((route) => route.request().headers()["x-vote-marker"])).toEqual(markers);
  const replies = [page, tab].map((view) => view.waitForResponse("**" + apiPath + "/votes"));
  await Promise.all(pending.map((route) => route.continue()));
  for (const reply of await Promise.all(replies)) expect(reply.status()).toBe(200);
  const snapshot = await (await request.get(apiPath)).json();
  const winner = snapshot.options.find((option: { count: number }) => option.count === 1)?.label;
  expect(choices).toContain(winner);
  expect(snapshot.revision).toBe(2);
  await expectReceipt(page, winner, "1 vote");
  await expectReceipt(tab, winner, "1 vote");
});

test("a service failure and a lost acknowledgement preserve a choice for safe retry", async ({ page, request }) => {
  const { path, apiPath } = await publish(request);
  await page.goto(path);
  await expect(submit(page)).toBeEnabled();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  let attempts = 0;
  let committed = false;
  await page.route("**" + apiPath + "/votes", async (route) => {
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 503 });
    if (attempts === 2) {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committed = true;
    }
    if (attempts === 3) await route.continue();
  });
  const selection = page.getByRole("radio", { name: choices[0] });
  const alert = ballot(page).getByRole("alert");
  await selection.click();
  await submit(page).click();
  await expect(alert).toHaveText(voteFailure);
  await expect(selection).toBeChecked();
  const retry = page.getByRole("button", { name: "Try again" });
  await retry.click();
  await expect.poll(() => committed).toBe(true);
  await page.clock.runFor(9999);
  await expect(page.getByRole("button", { name: "Submitting vote…" })).toBeDisabled();
  await expect(alert).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(alert).toHaveText(voteFailure);
  await expect(selection).toBeChecked();
  await retry.click();
  await expectReceipt(page, choices[0], "1 vote");
  expect(attempts).toBe(3);
  expect((await (await request.get(apiPath)).json()).revision).toBe(2);
});

for (const failure of ["open", "readback"] as const) {
  test(`the tally remains usable when voting storage fails at ${failure}`, async ({ page, request }) => {
    const { path, apiPath } = await publish(request);
    await page.addInitScript((failure) => {
      if (failure === "open") {
        Object.defineProperty(window, "indexedDB", {
          get() { throw new DOMException("Storage blocked", "SecurityError"); },
        });
      } else {
        const transaction = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (names, mode, options) {
          if (mode === undefined || mode === "readonly") throw new DOMException("Read blocked", "SecurityError");
          return transaction.call(this, names, mode, options);
        };
      }
    }, failure);
    const personalRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(apiPath + "/")) personalRequests.push(request.url());
    });
    await page.goto(path);
    await expect(page.getByText(storageWarning, { exact: true })).toBeVisible();
    await expect(page.getByText("0 votes", { exact: true })).toBeVisible();
    await expect(submit(page)).toBeDisabled();
    await expect(page.getByRole("radio", { name: choices[0] })).toBeDisabled();
    expect(personalRequests).toEqual([]);
  });
}

test("a failed first personal lookup recovers an unvoted marker on the next tick", async ({ page, request }) => {
  const { path, apiPath } = await publish(request);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const markers: string[] = [];
  await page.route("**" + apiPath + "/me", (route) => {
    markers.push(route.request().headers()["x-vote-marker"]);
    return markers.length === 1 ? route.fulfill({ status: 503 }) : route.continue();
  });
  await page.goto(path);
  await expect(page.getByText("0 votes", { exact: true })).toBeVisible();
  await expect.poll(() => markers.length).toBe(1);
  await expect(submit(page)).toBeDisabled();
  await page.clock.runFor(1999);
  expect(markers).toHaveLength(1);
  await page.clock.runFor(1);
  await expect(submit(page)).toBeEnabled();
  expect(markers).toEqual([markers[0], markers[0]]);
});

test("an expired personal lookup cannot overwrite the restored vote", async ({ page, request }) => {
  const { path, apiPath } = await publish(request);
  await page.goto(path);
  await page.getByRole("radio", { name: choices[0] }).click();
  await submit(page).click();
  await expectReceipt(page, choices[0], "1 vote");
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  // Let the expired fetch finish so the UI must ignore its response even if abort is ineffective.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => fetch(input, String(input).endsWith("/me") ? { ...init, signal: undefined } : init);
  });
  const attempts: Route[] = [];
  await page.route("**" + apiPath + "/me", (route) => {
    attempts.push(route);
    if (attempts.length > 1) return route.continue();
  });
  await page.reload();
  await expect(page.getByText("1 vote", { exact: true })).toBeVisible();
  await expect(submit(page)).toBeDisabled();
  await expect.poll(() => attempts.length).toBe(1);
  await page.clock.runFor(9999);
  expect(attempts).toHaveLength(1);
  await expect(submit(page)).toBeDisabled();
  await page.clock.runFor(2001);
  await expectReceipt(page, choices[0], "1 vote");
  expect(attempts).toHaveLength(2);
  const lateResponse = page.waitForResponse("**" + apiPath + "/me");
  await attempts[0].fulfill({ json: { option_id: null, can_manage: false } });
  await lateResponse;
  await page.clock.runFor(4000);
  await expectReceipt(page, choices[0], "1 vote");
  expect(attempts).toHaveLength(2);
});

test("publication explains that the share link lets anyone view the tally and vote", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Question" }).fill(question);
  await page.getByRole("textbox", { name: "Option 1", exact: true }).fill(choices[0]);
  await page.getByRole("textbox", { name: "Option 2", exact: true }).fill(choices[1]);
  await page.getByRole("button", { name: "Publish poll" }).click();
  await expect(page.getByText("Anyone with the link can view the tally and vote.", { exact: true })).toBeVisible();
});

test("a confirmed vote keeps its receipt and recovers the tally after failed refreshes", async ({ page, request }) => {
  const { path, apiPath } = await publish(request);
  let snapshots = 0;
  await page.route("**" + apiPath, async (route) => {
    snapshots++;
    if (snapshots === 2) {
      await route.fulfill({ status: 503 });
    } else if (snapshots !== 3) {
      await route.continue();
    }
  });
  await page.goto(path);
  await page.getByRole("radio", { name: choices[0] }).click();
  await submit(page).click();
  await expectReceipt(page, choices[0], "0 votes");
  await expect.poll(() => snapshots).toBe(3);
  await expectReceipt(page, choices[0], "0 votes");
  await expect(page.getByRole("complementary", { name: "Current tally" }).getByText("1 vote", { exact: true }))
    .toBeVisible({ timeout: 15_000 });
  await expectReceipt(page, choices[0], "1 vote");
  expect(snapshots).toBe(4);
  expect((await (await request.get(apiPath)).json()).revision).toBe(2);
});

test("forced colors preserves a visible checked radio indicator", async ({ page, request }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const { path } = await publish(request);
  await page.goto(path);
  expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
  await expect(submit(page)).toBeEnabled();

  const first = page.getByRole("radio", { name: choices[0] });
  const indicator = page.locator("label").filter({ has: first }).locator('[aria-hidden="true"]');
  // Apply the forced palette to the radio outline consistently across engines.
  await indicator.evaluate((element) => {
    element.style.background = "Canvas";
    element.style.borderColor = "CanvasText";
  });
  const { x, y, width, height } = (await indicator.boundingBox())!;
  const clip = { x: x + width / 4, y: y + height / 4, width: width / 2, height: height / 2 };
  const unchecked = await page.screenshot({ clip });
  await first.check();
  await expect(first).toBeChecked();
  const checked = await page.screenshot({ clip });
  expect(checked.equals(unchecked)).toBe(false);

  await page.getByRole("radio", { name: choices[1] }).check();
  await expect(first).not.toBeChecked();
  expect((await page.screenshot({ clip })).equals(unchecked)).toBe(true);
});
