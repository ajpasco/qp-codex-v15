import { expect, test, type Locator, type Page } from "@playwright/test";

const question = "When should we hold the <book swap>?";
const choices = ["Sunday afternoon", "<strong>Saturday morning</strong>"];
const failure = "We couldn't confirm publication. Try again.";
const loadFailure = "Couldn't load the poll. Try again.";
const storageWarning = "Allow this browser to save site data before publishing if you want to edit or delete this poll.";

function fields(page: Page) {
  return [page.getByLabel("Question"), page.getByLabel("Option 1", { exact: true }), page.getByLabel("Option 2", { exact: true })];
}

async function fillPoll(page: Page, values = [question, ...choices]) {
  for (const [index, field] of fields(page).entries()) await field.fill(values[index]);
}

async function expectEntries(page: Page, values = [question, ...choices]) {
  for (const [index, field] of fields(page).entries()) await expect(field).toHaveValue(values[index]);
}

async function expectTarget(target: Locator) {
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

async function expectFocus(page: Page, target: Locator) {
  await expect(target).toBeFocused();
  expect(await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(":focus-visible") && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
  })).toBe(true);
  await expectTarget(target);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()?.width);
}

test("a keyboard user publishes, copies and opens the same zero-count poll in two profiles", async ({ page, browser, baseURL }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => document.body.setAttribute("data-test-copied", text) },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("textbox")).toHaveCount(3);
  for (const [index, field] of fields(page).entries()) {
    await page.keyboard.press("Tab");
    await expectFocus(page, field);
    // Insert text after reaching the field through the normal tab order.
    await page.keyboard.insertText([question, ...choices][index]);
  }
  const add = page.getByRole("button", { name: "Add option" });
  await page.keyboard.press("Tab");
  await expectFocus(page, add);
  const publish = page.getByRole("button", { name: "Publish poll" });
  await page.keyboard.press("Tab");
  await expectFocus(page, publish);
  const published = page.waitForResponse((response) => response.url().endsWith("/api/polls") && response.request().method() === "POST");
  await page.keyboard.press("Enter");
  const response = await published;
  expect(response.status()).toBe(201);
  const request = response.request();
  const proof = request.headers()["x-creator-proof"];
  const key = request.headers()["x-publish-key"];
  expect(proof).toMatch(/^[0-9a-f]{64}$/);
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect(proof).not.toBe(key);
  await expect(page.getByRole("heading", { name: "Your poll is ready" })).toBeFocused();
  const urlInput = page.getByLabel("Poll link");
  const copy = page.getByRole("button", { name: "Copy link" });
  const open = page.getByRole("link", { name: "Open poll" });
  await page.keyboard.press("Tab");
  await expectFocus(page, urlInput);
  await page.keyboard.press("ControlOrMeta+a");
  const url = await urlInput.inputValue();
  expect(await urlInput.evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!)).toBe(url.length);
  expect(url).toMatch(new RegExp("^" + baseURL!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/p/[0-9a-f-]+$"));
  expect(url).not.toContain(proof);
  expect(url).not.toContain(key);
  const shareId = new URL(url).pathname.split("/").at(-1)!;
  const saved = await page.evaluate((id) => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open("quick-poll");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const read = database.transaction("proofs").objectStore("proofs").get("creator:" + id);
      read.onsuccess = () => { database.close(); resolve(read.result); };
      read.onerror = () => { database.close(); reject(read.error); };
    };
  }), shareId);
  expect(saved).toBe(proof);
  await page.keyboard.press("Tab");
  await expectFocus(page, copy);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-test-copied", url);
  await page.keyboard.press("Tab");
  await expectFocus(page, open);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(url);

  const visitor = await browser.newContext({ viewport: page.viewportSize() });
  try {
    const otherPage = await visitor.newPage();
    await otherPage.goto(url);
    for (const view of [page, otherPage]) {
      await expect(view.getByRole("heading", { name: question })).toBeVisible();
      const tally = view.getByRole("complementary", { name: "Current tally" });
      await expect(tally.getByText("0 votes", { exact: true })).toBeVisible();
      await expect(tally.getByRole("listitem")).toHaveText(choices.map((choice) => new RegExp(choice + "\\s*0")));
      await expect(view.locator("strong")).toHaveCount(0);
    }
    const path = new URL(url).pathname;
    const publicResponse = await otherPage.request.get("/api/polls/" + path.split("/").at(-1));
    expect(publicResponse.headers()["cache-control"]).toBe("no-store");
    const snapshot = await publicResponse.json();
    expect(snapshot).toEqual({
      question, revision: 1, options: choices.map((label) => ({ id: expect.any(String), label, count: 0 })),
    });
  } finally {
    await visitor.close();
  }
});

test("option controls enforce the bounds and accept the exact text limits", async ({ page }) => {
  await page.goto("/");
  const add = page.getByRole("button", { name: "Add option" });
  const remove = (position: number) => page.getByRole("button", { name: `Remove option ${position}` });
  await expect(page.getByText("Required · One line · Up to 200 characters")).toBeVisible();
  await expect(page.getByText("Two to five options. Each is required, one line, up to 80 characters.")).toBeVisible();
  await expect(remove(1)).toBeDisabled();
  await expect(remove(2)).toBeDisabled();
  for (let position = 3; position <= 5; position++) {
    await add.click();
    await expect(page.getByLabel(`Option ${position}`, { exact: true })).toBeVisible();
    await expectTarget(remove(position));
  }
  await expect(add).toBeDisabled();
  for (let position = 5; position >= 3; position--) await remove(position).click();
  await expect(remove(1)).toBeDisabled();
  await expect(remove(2)).toBeDisabled();
  await expect(page.getByRole("textbox")).toHaveCount(3);
  await fillPoll(page, ["q".repeat(200), "🎈".repeat(80), "b".repeat(80)]);
  await page.getByRole("button", { name: "Publish poll" }).click();
  await expect(page.getByRole("heading", { name: "Your poll is ready" })).toBeVisible();
});

test("validation stays beside each field and preserves blank, multiline, long and duplicate input", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/polls")) requests++;
  });
  await page.goto("/");
  const publish = page.getByRole("button", { name: "Publish poll" });
  for (const { values, messages } of [
    { values: [" ", "", "  "], messages: ["Enter a question.", "Enter an option.", "Enter an option."] },
    { values: ["one\ntwo", "one\ntwo", "Second"], messages: ["Enter the question on one line.", "Enter the option on one line."] },
    { values: ["q".repeat(201), "a".repeat(81), "Second"], messages: ["Use 200 characters or fewer.", "Use 80 characters or fewer."] },
    { values: ["When?", " North ", "nORTH"], messages: [null, null, "Enter a different option."] },
  ]) {
    await fillPoll(page, values);
    await publish.click();
    for (const [index, message] of messages.entries()) {
      if (message) await expect(fields(page)[index]).toHaveAccessibleDescription(new RegExp(message));
    }
    await expectEntries(page, values);
  }
  expect(requests).toBe(0);
  await fillPoll(page);
  await publish.click();
  await expect(page.getByRole("heading", { name: "Your poll is ready" })).toBeVisible();
});

test("a service error and ten-second timeout preserve the frozen publication for retry", async ({ page }) => {
  await page.goto("/");
  await fillPoll(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const attempts: { body: unknown; key: string; proof: string }[] = [];
  await page.route("**/api/polls", async (route) => {
    const request = route.request();
    attempts.push({
      body: request.postDataJSON(), key: request.headers()["x-publish-key"],
      proof: request.headers()["x-creator-proof"],
    });
    if (attempts.length === 1) await route.fulfill({ status: 503 });
    if (attempts.length === 2) {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
    }
    if (attempts.length === 3) await route.continue();
  });
  const publish = page.getByRole("button", { name: "Publish poll" });
  await publish.click();
  await expect(page.getByText(failure, { exact: true })).toBeVisible();
  await expectEntries(page);
  await publish.click();
  const publishing = page.getByRole("button", { name: "Publishing…" });
  await expect(publishing).toBeDisabled();
  await expect.poll(() => attempts.length).toBe(2);
  await page.clock.runFor(9999);
  await expect(publishing).toBeDisabled();
  await page.clock.runFor(1);
  await expect(page.getByText(failure, { exact: true })).toBeVisible();
  await expectEntries(page);
  await publish.click();
  await expect(page.getByRole("heading", { name: "Your poll is ready" })).toBeVisible();
  expect(attempts).toHaveLength(3);
  expect(attempts).toEqual([attempts[0], attempts[0], attempts[0]]);
});

test("clipboard failure keeps the URL selectable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/");
  await fillPoll(page);
  await page.getByRole("button", { name: "Publish poll" }).click();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Couldn't copy the link. Select it to copy it manually.")).toBeVisible();
  const url = page.getByLabel("Poll link");
  await expect(url).toBeVisible();
  await url.selectText();
  expect(await url.evaluate((input: HTMLInputElement) => input.selectionEnd)).toBe((await url.inputValue()).length);
});

test("the storage warning precedes publication and enabling storage cannot add proof on retry", async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.indexedDB;
    Object.defineProperty(window, "indexedDB", {
      get() {
        if (document.body?.dataset.testStorage === "enabled") return original;
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });
  });
  const attempts: { body: unknown; key: string; proof?: string }[] = [];
  await page.route("**/api/polls", async (route) => {
    const request = route.request();
    attempts.push({
      body: request.postDataJSON(), key: request.headers()["x-publish-key"],
      proof: request.headers()["x-creator-proof"],
    });
    if (attempts.length === 1) await route.fulfill({ status: 503 });
    else await route.continue();
  });
  await page.goto("/");
  await expect(page.getByText(storageWarning, { exact: true })).toBeVisible();
  expect(attempts).toHaveLength(0);
  await fillPoll(page);
  const publish = page.getByRole("button", { name: "Publish poll" });
  await publish.click();
  await expect(page.getByText(failure, { exact: true })).toBeVisible();
  await page.evaluate(() => { document.body.dataset.testStorage = "enabled"; });
  await publish.click();
  await expect(page.getByText("This poll was published without edit or delete access.")).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].proof).toBeUndefined();
  expect(attempts[1]).toEqual(attempts[0]);
  await page.getByRole("link", { name: "Open poll" }).click();
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  await expect(page.getByRole("button", { name: /edit|delete/i })).toHaveCount(0);
});

test("direct links handle missing polls, service errors and ten-second retry deadlines", async ({ page }) => {
  await page.goto("/p/00000000-0000-4000-8000-000000000001");
  await expect(page.getByText("This poll is unavailable.", { exact: true })).toBeVisible();
  let attempts = 0;
  let serveSnapshot = false;
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.route("**/api/polls/*", async (route) => {
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 503 });
    if (serveSnapshot) await route.fulfill({
      json: { question, revision: 1, options: [{ id: "one", label: choices[0], count: 0 }, { id: "two", label: choices[1], count: 1 }] },
    });
  });
  await page.goto("/p/00000000-0000-4000-8000-000000000002");
  await expect(page.getByText(loadFailure, { exact: true })).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry" });
  await retry.click();
  await expect.poll(() => attempts).toBe(2);
  await page.clock.runFor(9999);
  expect(await page.getByText(loadFailure, { exact: true }).count()).toBe(0);
  await page.clock.runFor(1);
  await expect(page.getByText(loadFailure, { exact: true })).toBeVisible();
  serveSnapshot = true;
  await retry.click();
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  await expect(page.getByText("1 vote", { exact: true })).toBeVisible();
  serveSnapshot = false;
  const unansweredId = "00000000-0000-4000-8000-000000000004";
  const unanswered = page.waitForRequest((request) => request.url().endsWith("/api/polls/" + unansweredId));
  await page.goto("/p/" + unansweredId);
  await unanswered;
  await page.clock.runFor(10000);
  await expect(page.getByText(loadFailure, { exact: true })).toBeVisible();
  await expect(retry).toBeEnabled();
});

test("the tally groups per-option counts and total votes in US English", async ({ page }) => {
  await page.route("**/api/polls/*", (route) => route.fulfill({
    json: { question, revision: 8, options: [{ id: "one", label: choices[0], count: 1249 }, { id: "two", label: choices[1], count: 1 }] },
  }));
  await page.goto("/p/00000000-0000-4000-8000-000000000003");
  const tally = page.getByRole("complementary", { name: "Current tally" });
  await expect(tally.getByText("1,249", { exact: true })).toBeVisible();
  await expect(tally.getByText("1,250 votes", { exact: true })).toBeVisible();
});
