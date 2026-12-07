import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

const question = "When should we hold the book swap?";
const changedQuestion = "When should we hold the neighborhood book swap?";
const options = ["Saturday morning", "Sunday afternoon"];
const unavailable = "This poll is unavailable.";
const deleteFailure = "Couldn't confirm deletion. Try again.";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function heading(page: Page, name: string) {
  return page.getByRole("heading", { name, exact: true });
}

function tally(page: Page) {
  return page.getByRole("complementary", { name: "Current tally" });
}

function fields(page: Page) {
  return ["Question", "Option 1", "Option 2"].map((name) =>
    page.getByRole("textbox", { name, exact: true }));
}

async function draft(page: Page) {
  await page.goto("/");
  for (const [index, field] of fields(page).entries()) {
    await field.fill([question, ...options][index]);
  }
}

async function publish(page: Page) {
  await button(page, "Publish poll").click();
  const link = page.getByRole("textbox", { name: "Poll link" });
  await expect(link).toBeVisible();
  return link.inputValue();
}

async function openPoll(page: Page) {
  await page.getByRole("link", { name: "Open poll" }).click();
}

async function confirmDialog(page: Page) {
  await button(page, "Delete poll").click();
  await expect(heading(page, "Delete this poll?")).toBeVisible();
  await expect(page.getByText("Deleting this poll makes its link and results unavailable to everyone.")).toBeVisible();
}

test("rehearses create, share, edit, live voting, duplicate prevention and deletion", async ({ page, browser }) => {
  await draft(page);
  await page.route("**/api/polls", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await button(page, "Publish poll").click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("We couldn't confirm publication. Try again.");
  for (const [index, field] of fields(page).entries()) {
    await expect(field).toHaveValue([question, ...options][index]);
  }
  const link = await publish(page);
  await expect(page.getByText("Use the browser that created this poll to edit or delete it.")).toBeVisible();
  await openPoll(page);

  const viewer = await browser.newPage({ viewport: page.viewportSize()! });
  try {
    await viewer.goto(link);
    await expect(heading(viewer, question)).toBeVisible();
    await expect(tally(viewer).getByText("0 votes")).toBeVisible();
    await expect(button(viewer, "Delete poll")).toHaveCount(0);
    await button(page, "Edit poll").click();
    await fields(page)[0].fill(changedQuestion);
    await button(page, "Save changes").click();
    await expect(heading(viewer, changedQuestion)).toBeVisible({ timeout: 5000 });

    const voting = viewer.waitForRequest((request) => request.url().endsWith("/votes"));
    await viewer.getByRole("radio", { name: options[1] }).check();
    const started = Date.now();
    await button(viewer, "Submit vote").click();
    await expect(tally(page).getByText("1 vote", { exact: true })).toBeVisible({ timeout: 5000 });
    expect(Date.now() - started).toBeLessThanOrEqual(5000);
    await expect(viewer.getByText("Your vote is counted", { exact: false })).toBeVisible();
    const originalVote = await voting;
    const replay = await viewer.request.post(originalVote.url(), {
      headers: { "X-Vote-Marker": originalVote.headers()["x-vote-marker"] },
      data: originalVote.postDataJSON(),
    });
    expect(replay.ok()).toBe(true);
    const publicApi = new URL(new URL(link).pathname.replace("/p/", "/api/polls/"), link).href;
    const counted = await (await viewer.request.get(publicApi)).json();
    expect(counted.options.map((option: { count: number }) => option.count)).toEqual([0, 1]);
    await expect(page.getByText("Editing is closed because voting has started.")).toBeVisible();

    await confirmDialog(page);
    await button(page, "Cancel").click();
    await expect(heading(page, changedQuestion)).toBeVisible();
    expect(await (await viewer.request.get(publicApi)).json()).toEqual(counted);

    await confirmDialog(page);
    let pending: Route | undefined;
    let submissions = 0;
    let holdCreatorSnapshot = false;
    await page.route("**/api/polls/*", async (route) => {
      if (route.request().method() === "GET" && holdCreatorSnapshot) {
        await route.fulfill({ json: counted });
        return;
      }
      if (route.request().method() !== "DELETE") await route.continue();
      else { pending = route; submissions++; }
    });
    await button(page, "Delete poll").click();
    await expect(button(page, "Deleting…")).toBeDisabled();
    await expect(button(page, "Cancel")).toBeDisabled();
    await expect.poll(() => Boolean(pending)).toBe(true);
    expect(submissions).toBe(1);
    // A 404 on the creator page must not mask continued polling after the 204.
    holdCreatorSnapshot = true;
    await pending!.continue();
    await expect(heading(page, "Poll deleted.")).toBeVisible();
    await expect(heading(viewer, unavailable)).toBeVisible({ timeout: 5000 });
    await viewer.reload();
    await expect(heading(viewer, unavailable)).toBeVisible();
    await expect(page.waitForRequest((request) => request.method() === "GET" && request.url() === publicApi,
      { timeout: 2400 })).rejects.toThrow(/Timeout/);
  } finally {
    await viewer.close();
  }
});

test("a poll published without proof stays public after site data becomes available", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("storageEnabled")) {
      Object.defineProperty(window, "indexedDB", { get: () => { throw new Error("Blocked"); } });
    }
  });
  await draft(page);
  await expect(page.getByText("Allow this browser to save site data before publishing if you want to edit or delete this poll.")).toBeVisible();
  await publish(page);
  await expect(page.getByText("This poll was published without edit or delete access.")).toBeVisible();
  await openPoll(page);
  await expect(page.getByText("Allow this browser to save site data to vote.")).toBeVisible();
  await expect(button(page, "Delete poll")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("storageEnabled", "true"));
  await page.reload();
  await expect(button(page, "Submit vote")).toBeEnabled();
  await expect(button(page, "Delete poll")).toHaveCount(0);
  await expect(tally(page).getByText("0 votes")).toBeVisible();
});

test("clearing creator proof closes deletion confirmation and returns focus to the public poll", async ({ page }) => {
  await draft(page);
  const url = await publish(page);
  await openPoll(page);
  await confirmDialog(page);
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

  await expect(heading(page, question)).toBeFocused();
  await expect(heading(page, "Delete this poll?")).toHaveCount(0);
  await expect(button(page, "Delete poll")).toHaveCount(0);
  await expect(tally(page).getByText("0 votes")).toBeVisible();
});

test("a lost acknowledgement resolves with the same key after a polling 404", async ({ page, browser }) => {
  test.setTimeout(45_000);
  await draft(page);
  const url = await publish(page);
  await openPoll(page);
  await confirmDialog(page);

  const viewer = await browser.newPage();
  try {
    await viewer.goto(url);
    await expect(heading(viewer, question)).toBeVisible();
    const keys: (string | undefined)[] = [];
    let reads = 0;
    await page.route("**/api/polls/*", async (route) => {
      if (route.request().method() !== "DELETE") {
        reads++;
        await route.continue();
        return;
      }
      keys.push(route.request().headers()["x-delete-key"]);
      if (keys.length === 1) await route.fulfill({ status: 503 });
      else if (keys.length === 2) {
        const deleted = await route.fetch();
        expect(deleted.status()).toBe(204);
        // Simulate a commit without an acknowledgement. The browser times out this attempt.
      } else {
        await route.continue();
      }
    });

    await button(page, "Delete poll").click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(deleteFailure);
    const gone = page.waitForResponse((response) =>
      response.url().includes("/api/polls/") && response.request().method() === "GET" && response.status() === 404);
    const started = Date.now();
    await button(page, "Try again").click();
    await gone;
    await expect(heading(viewer, unavailable)).toBeVisible({ timeout: 5000 });
    await expect(button(page, "Deleting…")).toBeDisabled();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(deleteFailure, { timeout: 11_000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(9900);
    await expect(button(page, "Cancel")).toHaveCount(0);
    const acknowledged = page.waitForResponse((response) => response.request().method() === "DELETE");
    await button(page, "Try again").click();
    expect((await acknowledged).status()).toBe(204);
    await expect(heading(page, "Poll deleted.")).toBeVisible();
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
    expect(keys[0]).toMatch(/^[a-f0-9]{64}$/);
    const readsAfterDeletion = reads;
    await expect(page.waitForRequest((request) => request.method() === "GET" && request.url().includes("/api/polls/"),
      { timeout: 2400 })).rejects.toThrow(/Timeout/);
    expect(reads).toBe(readsAfterDeletion);
  } finally {
    await viewer.close();
  }
});

test("canceling after an error keeps the retry available if the next refresh finds the poll deleted", async ({ page }) => {
  await draft(page);
  const url = await publish(page);
  await openPoll(page);
  await confirmDialog(page);
  const api = "**" + new URL(url).pathname.replace("/p/", "/api/polls/");
  let key: string | undefined;
  let deliverUnavailable = false;
  await page.route(api, async (route) => {
    const request = route.request();
    if (request.method() === "GET" && !deliverUnavailable) {
      await route.fulfill({ status: 503 });
    } else if (request.method() === "DELETE" && key === undefined) {
      key = request.headers()["x-delete-key"];
      expect((await route.fetch()).status()).toBe(204);
      await route.fulfill({ status: 503 });
    } else {
      await route.continue();
    }
  });

  await button(page, "Delete poll").click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(deleteFailure);
  await button(page, "Cancel").click();
  await expect(heading(page, question)).toBeVisible();
  deliverUnavailable = true;
  await expect(button(page, "Try again")).toBeFocused();
  await expect(button(page, "Cancel")).toHaveCount(0);
  const retry = page.waitForResponse((response) => response.request().method() === "DELETE");
  await button(page, "Try again").click();
  const acknowledgement = await retry;
  expect(acknowledgement.request().headers()["x-delete-key"]).toBe(key);
  expect(acknowledgement.status()).toBe(204);
  await expect(heading(page, "Poll deleted.")).toBeFocused();
});

test("a retired publish retry ends the submission and shows the unavailable state", async ({ page }) => {
  await draft(page);
  let published = false;
  await page.route("**/api/polls", async (route) => {
    if (published) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    const { share_url: path } = await response.json();
    const proof = route.request().headers()["x-creator-proof"];
    const deleted = await page.request.delete(new URL(path.replace("/p/", "/api/polls/"), route.request().url()).href, {
      headers: { "X-Creator-Proof": proof, "X-Delete-Key": "ab".repeat(32) },
    });
    expect(deleted.status()).toBe(204);
    published = true;
    await route.fulfill({ status: 503 });
  });
  await button(page, "Publish poll").click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("We couldn't confirm publication. Try again.");
  const retired = page.waitForResponse((response) => response.url().endsWith("/api/polls"));
  await button(page, "Publish poll").click();
  expect((await retired).status()).toBe(410);
  await expect(heading(page, unavailable)).toBeVisible();
  await expect(button(page, "Publish poll")).toHaveCount(0);
});

async function tabTo(page: Page, control: Locator) {
  await expect(control).toBeEnabled();
  for (let step = 0; step < 12; step++) {
    if (await control.evaluate((element) => element === document.activeElement && element.matches(":focus-visible"))) break;
    await page.keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
  expect(await control.evaluate((element) => {
    const { outlineStyle, outlineWidth } = getComputedStyle(element);
    return element.matches(":focus-visible") && outlineStyle !== "none" && parseFloat(outlineWidth) > 0;
  })).toBe(true);
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

test("the keyboard can confirm, cancel, submit and retry before voting", async ({ page }) => {
  await draft(page);
  await publish(page);
  await openPoll(page);
  const remove = button(page, "Delete poll");
  await tabTo(page, remove);
  await page.keyboard.press("Enter");
  await expect(heading(page, "Delete this poll?")).toBeVisible();
  await tabTo(page, button(page, "Cancel"));
  await page.keyboard.press("Enter");
  await expect(remove).toBeFocused();
  await expect(tally(page).getByText("0 votes")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Delete this poll?")).toBeVisible();
  let intercepted = false;
  await page.route("**/api/polls/*", async (route) => {
    if (route.request().method() === "DELETE" && !intercepted) {
      intercepted = true;
      await route.fulfill({ status: 503 });
    } else await route.continue();
  });
  await tabTo(page, remove);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(deleteFailure);
  await tabTo(page, button(page, "Try again"));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Poll deleted.")).toBeFocused();
});
