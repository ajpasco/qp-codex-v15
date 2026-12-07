import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

const question = "When should we hold the neighborhood book swap?";
const options = ["Saturday morning", "Saturday afternoon", "Sunday afternoon"];
const editHint = "Use the browser that created this poll to edit or delete it.";
const saveFailure = "Couldn't confirm the changes. Try again.";
const editingClosed = "Editing is closed because voting has started.";
const changedChoice = "That option changed. Choose again.";

function field(page: Page, name: string) {
  return page.getByRole("textbox", { name, exact: true });
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function publish(page: Page) {
  await page.goto("/");
  await field(page, "Question").fill(question);
  await button(page, "Add option").click();
  for (const [index, option] of options.entries()) {
    await field(page, `Option ${index + 1}`).fill(option);
  }
  const response = page.waitForResponse((item) =>
    item.url().endsWith("/api/polls") && item.request().method() === "POST");
  await button(page, "Publish poll").click();
  const published = await response;
  expect(published.status()).toBe(201);
  return {
    url: await field(page, "Poll link").inputValue(),
    proof: published.request().headers()["x-creator-proof"],
  };
}

async function openEditor(page: Page) {
  await button(page, "Edit poll").click();
  await expect(page.getByRole("heading", { name: "Edit poll", exact: true })).toBeVisible();
}

async function expectPrefill(page: Page) {
  await expect(field(page, "Question")).toHaveValue(question);
  for (const [index, option] of options.entries()) {
    await expect(field(page, `Option ${index + 1}`)).toHaveValue(option);
  }
}

test("the creator saves or cancels at the same URL and a viewer refreshes in place", async ({ page, browser }) => {
  const { url } = await publish(page);
  await expect(page.getByText(editHint, { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Open poll" }).click();
  const visitor = await browser.newPage({ viewport: page.viewportSize()! });
  try {
    await visitor.goto(url);
    await expect(visitor.getByRole("heading", { name: question })).toBeVisible();
    await visitor.evaluate(() => { document.body.dataset.testOriginalDocument = "yes"; });
    await expect(button(visitor, "Edit poll")).toHaveCount(0);

    await openEditor(page);
    await expectPrefill(page);
    await field(page, "Question").fill("Unsaved question");
    await button(page, "Cancel").click();
    await expect(page.getByRole("heading", { name: question })).toBeVisible();
    await expect(page).toHaveURL(url);

    await openEditor(page);
    await expectPrefill(page);
    await field(page, "Question").fill("Which day works best?");
    await field(page, "Option 2").fill("Saturday evening");
    let pending: Route | undefined;
    let submissions = 0;
    await page.route("**/api/polls/*", async (route) => {
      if (route.request().method() !== "PUT") await route.continue();
      else { pending = route; submissions++; }
    });
    await button(page, "Save changes").click();
    await expect(button(page, "Saving…")).toBeDisabled();
    await expect(field(page, "Question")).not.toBeEditable();
    await page.locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect.poll(() => Boolean(pending)).toBe(true);
    await pending!.continue();

    await expect(page.getByRole("heading", { name: "Which day works best?" })).toBeVisible();
    await expect(page).toHaveURL(url);
    expect(submissions).toBe(1);
    await expect(visitor.getByRole("heading", { name: "Which day works best?" })).toBeVisible({ timeout: 5000 });
    await expect(visitor.getByRole("radio", { name: "Saturday evening" })).toBeVisible();
    await expect(visitor.locator("body")).toHaveAttribute("data-test-original-document", "yes");
    await expect(visitor).toHaveURL(url);
  } finally {
    await visitor.close();
  }
});

test("edit validation keeps all entries and the controls enforce the two-to-five range", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  await openEditor(page);
  const add = button(page, "Add option");
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await expect(page.getByText("Maximum of 5 options")).toBeVisible();
  for (const index of [5, 4, 3]) await button(page, `Remove option ${index}`).click();
  await expect(button(page, "Remove option 2")).toBeDisabled();
  await expect(page.getByText("Minimum of 2 options")).toBeVisible();

  const invalid = ["Question\n", "Saturday morning", " saturday MORNING "];
  await field(page, "Question").fill(invalid[0]);
  await field(page, "Option 2").fill(invalid[2]);
  await button(page, "Save changes").click();
  await expect(page.getByText("Enter the question on one line.")).toBeVisible();
  await expect(page.getByText("Enter a different option.")).toBeVisible();
  await expect(field(page, "Question")).toBeFocused();
  for (const [index, name] of ["Question", "Option 1", "Option 2"].entries()) {
    await expect(field(page, name)).toHaveValue(invalid[index]);
  }
  await field(page, "Question").fill(question);
  await field(page, "Option 2").fill("A".repeat(81));
  await button(page, "Save changes").click();
  await expect(field(page, "Option 2")).toHaveAccessibleDescription(/Use 80 characters or fewer/);
  await expect(field(page, "Option 2")).toHaveValue("A".repeat(81));
});

test("failed and unanswered saves retain the draft for retry", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  await openEditor(page);
  let attempts = 0;
  await page.route("**/api/polls/*", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 503 });
    if (attempts === 3) await route.continue();
  });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await field(page, "Question").fill("Still in the editor?");
  await field(page, "Option 1").fill("Early morning");
  await button(page, "Save changes").click();
  const warning = page.getByRole("alert").filter({ hasText: saveFailure });
  await expect(warning).toBeVisible();
  await expect(field(page, "Question")).toHaveValue("Still in the editor?");
  await button(page, "Save changes").click();
  await expect.poll(() => attempts).toBe(2);
  await page.clock.fastForward(9_999);
  await expect(warning).toHaveCount(0);
  await expect(button(page, "Saving…")).toBeDisabled();
  await page.clock.fastForward(1);
  await expect(warning).toBeVisible();
  await expect(field(page, "Question")).toHaveValue("Still in the editor?");
  await expect(field(page, "Option 1")).toHaveValue("Early morning");
  await button(page, "Save changes").click();
  await expect(page.getByRole("heading", { name: "Still in the editor?" })).toBeVisible();
});

test("creator access is independent of marker storage and is lost when proof is cleared", async ({ page, request }) => {
  const { url } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.addInitScript(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (names, mode, options) {
      if (mode === "readwrite") throw new DOMException("Write blocked", "SecurityError");
      return transaction.call(this, names, mode, options);
    };
  });
  const lookup = page.waitForResponse((response) => response.url().endsWith(apiPath + "/me"));
  await page.goto(url);
  const access = await lookup;
  expect(access.request().headers()["x-vote-marker"]).toBeUndefined();
  expect(await access.json()).toEqual({ can_manage: true, option_id: null });
  await expect(button(page, "Submit vote")).toBeDisabled();
  await openEditor(page);
  await button(page, "Cancel").click();

  // Deleting the full store also removes the vote marker but does not affect the public poll.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const removal = indexedDB.deleteDatabase("quick-poll");
    removal.onsuccess = () => resolve();
    removal.onerror = () => reject(removal.error);
    removal.onblocked = () => reject(new Error("Browser storage was left open"));
  }));
  await expect(button(page, "Edit poll")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Allow this browser to save site data to vote.")).toBeVisible();
  await expect(button(page, "Edit poll")).toHaveCount(0);
  expect((await request.put(apiPath, { data: { question: "Unauthorized", options } })).status()).toBe(403);
});

test("publishing with blocked storage supplies no edit hint or later edit access", async ({ page, context }) => {
  await context.addInitScript(() => {
    if (location.pathname === "/") {
      Object.defineProperty(window, "indexedDB", {
        get() { throw new DOMException("Storage blocked", "SecurityError"); },
      });
    }
  });
  const published = await publish(page);
  expect(published.proof).toBeUndefined();
  await expect(page.getByText("This poll was published without edit or delete access.")).toBeVisible();
  await expect(page.getByText(editHint, { exact: false })).toHaveCount(0);
  await page.goto(published.url);
  await expect(button(page, "Submit vote")).toBeEnabled();
  await expect(button(page, "Edit poll")).toHaveCount(0);
});

test("publication confirms edit access only while its creator proof is retained", async ({ page }) => {
  await page.route("**/api/polls", async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    expect(route.request().headers()["x-creator-proof"]).toBeDefined();
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const removal = indexedDB.deleteDatabase("quick-poll");
      removal.onsuccess = () => resolve();
      removal.onerror = () => reject(removal.error);
      removal.onblocked = () => reject(new Error("Browser storage was left open"));
    }));
    await route.fulfill({ response });
  });
  const { url } = await publish(page);
  await expect(page.getByText("This poll was published without edit or delete access.")).toBeVisible();
  await expect(page.getByText(editHint, { exact: false })).toHaveCount(0);
  await page.goto(url);
  await expect(button(page, "Submit vote")).toBeEnabled();
  await expect(button(page, "Edit poll")).toHaveCount(0);
});

test("temporary creator-proof read failures keep the editor draft available to retry", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  await openEditor(page);
  await field(page, "Question").fill("Keep the draft through storage errors?");
  await field(page, "Option 1").fill("Early morning");
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    const { dataset } = document.documentElement;
    dataset.proofReadFailures = "0";
    IDBObjectStore.prototype.get = function (key) {
      if (typeof key === "string" && key.startsWith("creator:")) {
        dataset.proofReadFailures = String(Number(dataset.proofReadFailures) + 1);
        throw new DOMException("Proof read failed", "UnknownError");
      }
      return get.call(this, key);
    };
    window.addEventListener("resume-proof-reads", () => { IDBObjectStore.prototype.get = get; }, { once: true });
  });

  // A background verification failed before Save was attempted.
  await expect(page.locator("html")).toHaveAttribute("data-proof-read-failures", /^[1-9]\d*$/);
  await expect(field(page, "Question")).toHaveValue("Keep the draft through storage errors?");
  await button(page, "Save changes").click();
  const warning = page.getByRole("alert").filter({ hasText: saveFailure });
  await expect(warning).toBeVisible();
  await expect(field(page, "Question")).toHaveValue("Keep the draft through storage errors?");
  await expect(field(page, "Option 1")).toHaveValue("Early morning");

  await page.evaluate(() => window.dispatchEvent(new Event("resume-proof-reads")));
  await button(page, "Save changes").click();
  await expect(page.getByRole("heading", { name: "Keep the draft through storage errors?" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Early morning" })).toBeVisible();
});

test("clearing creator proof returns the open editor to the public poll", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  await openEditor(page);
  await field(page, "Question").fill("Private draft");
  await page.evaluate((pollId) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("quick-poll", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction("proofs", "readwrite");
      transaction.objectStore("proofs").delete("creator:" + pollId);
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  }), new URL(url).pathname.split("/").pop());

  const ballot = page.getByRole("heading", { name: question });
  await expect(ballot).toBeFocused();
  await expect(field(page, "Question")).toHaveCount(0);
  await expect(button(page, "Save changes")).toHaveCount(0);
  await expect(button(page, "Edit poll")).toHaveCount(0);
  await expect(button(page, "Submit vote")).toBeEnabled();
  await expect(page).toHaveURL(url);
});

test("a first vote rejects the open editor draft and a fresh creator view shows editing closed", async ({ page, browser }) => {
  const { url } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.goto(url);
  await openEditor(page);
  const original = await (await page.request.get(apiPath)).json();
  // Keep the editor on its original snapshot so the PUT exercises the server's vote lock.
  const holdRefresh = (route: Route) => route.request().method() === "GET"
    ? route.fulfill({ json: original }) : route.continue();
  await page.route("**" + apiPath, holdRefresh);
  await field(page, "Question").fill("Unpublished draft");
  await field(page, "Option 1").fill("Alternate morning");
  const visitor = await browser.newPage({ viewport: page.viewportSize()! });
  try {
    await visitor.goto(url);
    await visitor.getByRole("radio", { name: options[0] }).check();
    await button(visitor, "Submit vote").click();
    await expect(visitor.getByText(/Your vote is counted/)).toBeVisible();
    await button(page, "Save changes").click();
    await expect(page.getByText(editingClosed, { exact: true })).toBeVisible();
    await expect(field(page, "Question")).toHaveValue("Unpublished draft");
    await expect(field(page, "Option 1")).toHaveValue("Alternate morning");
    await expect(button(page, "Save changes")).toBeDisabled();
    await expect(page).toHaveURL(url);
    await page.unroute("**" + apiPath, holdRefresh);
    await page.reload();
    await expect(page.getByRole("heading", { name: question })).toBeVisible();
    await expect(page.getByText(editingClosed, { exact: true })).toBeVisible();
    await expect(button(page, "Edit poll")).toHaveCount(0);
    await expect(visitor.getByText(editingClosed, { exact: true })).toHaveCount(0);
  } finally {
    await visitor.close();
  }
});

test("retrying an unanswered save preserves a newer edit from another creator tab", async ({ page, context }) => {
  const { url } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.goto(url);
  await openEditor(page);
  await field(page, "Question").fill("Question from the first tab");
  await page.route("**" + apiPath, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const saved = await route.fetch();
    expect(saved.status()).toBe(200);
    await route.abort();
  });
  await button(page, "Save changes").click();
  await expect(page.getByRole("alert").filter({ hasText: saveFailure })).toBeVisible();
  await page.unroute("**" + apiPath);

  const second = await context.newPage();
  try {
    await second.goto(url);
    await openEditor(second);
    await expect(field(second, "Question")).toHaveValue("Question from the first tab");
    await field(second, "Question").fill("Newer question from the second tab");
    await field(second, "Option 1").fill("An updated option");
    await button(second, "Save changes").click();
    await expect(second.getByRole("heading", { name: "Newer question from the second tab" })).toBeVisible();
    const newer = await (await page.request.get(apiPath)).json();

    await button(page, "Save changes").click();
    await expect(page.getByRole("alert").filter({ hasText: "This poll changed in another tab." })).toBeVisible();
    await expect(field(page, "Question")).toHaveValue("Question from the first tab");
    expect(await (await page.request.get(apiPath)).json()).toEqual(newer);
    await button(page, "Cancel").click();
    await expect(page.getByRole("heading", { name: "Newer question from the second tab" })).toBeVisible();
  } finally {
    await second.close();
  }
});

test("a creator can explicitly retry a stale draft using the conflict response", async ({ page }) => {
  const { url, proof } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.goto(url);
  await openEditor(page);
  await field(page, "Question").fill("Draft question to retry");
  await field(page, "Option 1").fill("Early Saturday");

  // Hold ordinary reads so the newer revision must come from the conflict response.
  const original = await (await page.request.get(apiPath)).json();
  await page.route("**" + apiPath, (route) => route.request().method() === "GET"
    ? route.fulfill({ json: original }) : route.continue());
  const otherSave = await page.request.put(apiPath, {
    headers: { "X-Creator-Proof": proof },
    data: { question: "Saved elsewhere", options, base_revision: original.revision },
  });
  expect(otherSave.status()).toBe(200);
  await button(page, "Save changes").click();

  const conflict = page.getByRole("alert").filter({ hasText: "This poll changed in another tab." });
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText(saveFailure);
  await expect(field(page, "Question")).toHaveValue("Draft question to retry");
  await expect(field(page, "Option 1")).toHaveValue("Early Saturday");
  expect(await (await page.request.get(apiPath)).json()).toEqual(await otherSave.json());

  await keyboardReach(page, button(page, "Try again"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Draft question to retry" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Early Saturday" })).toBeVisible();
  await expect(page).toHaveURL(url);
});

test("a live first vote closes editing while retaining an invalid draft", async ({ page, request }) => {
  const { url } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.goto(url);
  await openEditor(page);
  await field(page, "Question").fill("");
  await field(page, "Option 1").fill("Invalid draft kept in view");
  const snapshot = await (await request.get(apiPath)).json();
  const vote = await request.post(apiPath + "/votes", {
    headers: { "X-Vote-Marker": "ab".repeat(32) }, data: { option_id: snapshot.options[0].id },
  });
  expect(vote.status()).toBe(200);
  await expect(page.getByText(editingClosed, { exact: true })).toBeVisible();
  await expect(button(page, "Save changes")).toBeDisabled();
  await expect(field(page, "Question")).toHaveValue("");
  await expect(field(page, "Option 1")).toHaveValue("Invalid draft kept in view");
});

test("a retired choice warns on live refresh, while a moved choice stays selected", async ({ page, browser }) => {
  const { url } = await publish(page);
  await page.goto(url);
  const [retired, moved] = await Promise.all([
    browser.newPage({ viewport: page.viewportSize()! }),
    browser.newPage({ viewport: page.viewportSize()! }),
  ]);
  try {
    await Promise.all([retired.goto(url), moved.goto(url)]);
    await retired.getByRole("radio", { name: options[1] }).check();
    await moved.getByRole("radio", { name: options[2] }).check();
    await openEditor(page);
    await field(page, "Option 2").fill(options[2]);
    await field(page, "Option 3").fill("Sunday evening");
    await button(page, "Save changes").click();

    await expect(retired.getByRole("alert").filter({ hasText: changedChoice })).toBeVisible();
    await expect(retired.getByRole("radio", { name: options[1] })).toHaveCount(0);
    await expect(retired.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(moved.getByRole("radio", { name: options[2] })).toBeChecked();
    await expect(moved.getByText(changedChoice, { exact: true })).toHaveCount(0);
    await retired.getByRole("radio", { name: "Sunday evening" }).check();
    await expect(retired.getByText(changedChoice, { exact: true })).toHaveCount(0);
  } finally {
    await Promise.all([retired.close(), moved.close()]);
  }
});

test("a racing vote with a retired option gets the current ballot and can choose again", async ({ page, browser }) => {
  const { url } = await publish(page);
  const apiPath = new URL(url).pathname.replace("/p/", "/api/polls/");
  await page.goto(url);
  const visitor = await browser.newPage({ viewport: page.viewportSize()! });
  try {
    await visitor.goto(url);
    await visitor.getByRole("radio", { name: options[1] }).check();
    // Hold normal reads so the new ballot must come from the vote conflict.
    await visitor.route("**" + apiPath, () => {});
    let vote: Route | undefined;
    await visitor.route("**" + apiPath + "/votes", (route) => { vote = route; }, { times: 1 });
    await button(visitor, "Submit vote").click();
    await expect.poll(() => Boolean(vote)).toBe(true);

    await openEditor(page);
    await field(page, "Option 2").fill("Saturday evening");
    const saved = page.waitForResponse((response) => response.request().method() === "PUT");
    await button(page, "Save changes").click();
    expect((await saved).status()).toBe(200);
    await vote!.continue();

    await expect(visitor.getByRole("alert").filter({ hasText: changedChoice })).toBeVisible();
    await expect(visitor.getByRole("radio", { name: "Saturday evening" })).toBeVisible();
    await expect(visitor.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(visitor.getByRole("complementary").getByText("0 votes", { exact: true })).toBeVisible();
    await visitor.getByRole("radio", { name: "Saturday evening" }).check();
    await button(visitor, "Submit vote").click();
    await expect(visitor.getByText("Your vote is counted. You chose Saturday evening.")).toBeVisible();
  } finally {
    await visitor.close();
  }
});

async function keyboardReach(page: Page, target: Locator) {
  for (let step = 0; step < 15 && !await target.evaluate((element) => element === document.activeElement); step++) {
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  expect(await target.evaluate((element) =>
    element.matches(":focus-visible") && parseFloat(getComputedStyle(element).outlineWidth) > 0)).toBe(true);
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()?.width);
}

test("keyboard add and remove move focus to the appropriate option field", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  await openEditor(page);
  await keyboardReach(page, button(page, "Add option"));
  await page.keyboard.press("Enter");
  await expect(field(page, "Option 4")).toBeFocused();
  await page.keyboard.insertText("Extra option");
  await page.keyboard.press("Tab");
  await expect(button(page, "Remove option 4")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page, "Option 3")).toBeFocused();
  await expect(field(page, "Option 3")).toHaveValue(options[2]);
  expect(await field(page, "Option 3").evaluate((element) =>
    element.matches(":focus-visible") && parseFloat(getComputedStyle(element).outlineWidth) > 0)).toBe(true);
});

test("the editor and its failures are accessible by keyboard", async ({ page }) => {
  const { url } = await publish(page);
  await page.goto(url);
  const edit = button(page, "Edit poll");
  await expect(edit).toBeVisible();
  await keyboardReach(page, edit);
  await page.keyboard.press("Enter");
  await keyboardReach(page, field(page, "Question"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Keyboard draft");
  await keyboardReach(page, button(page, "Remove option 1"));
  await keyboardReach(page, button(page, "Add option"));
  await keyboardReach(page, button(page, "Save changes"));
  await page.route("**/api/polls/*", async (route) => {
    if (route.request().method() === "PUT") await route.fulfill({ status: 503 });
    else await route.continue();
  });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: saveFailure })).toBeVisible();
  await expect(field(page, "Question")).toHaveValue("Keyboard draft");
  await keyboardReach(page, button(page, "Cancel"));
  await page.keyboard.press("Enter");
  await expect(edit).toBeFocused();
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
});
