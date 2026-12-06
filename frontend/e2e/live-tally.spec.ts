import { randomBytes, randomUUID } from "node:crypto";

import { expect, test, type APIRequestContext, type Locator, type Page, type Route } from "@playwright/test";

const question = "When should we hold the neighborhood book swap?";
const choices = ["Saturday morning", "Sunday afternoon"];
const staleMessage = "Counts may be out of date.";
const unavailable = "This poll is unavailable.";

type Snapshot = {
  question: string;
  revision: number;
  options: { id: string; label: string; count: number }[];
};

async function publish(request: APIRequestContext, title = question) {
  const id = randomUUID();
  const api = "/api/polls/" + id;
  const response = await request.post("/api/polls", {
    headers: { "X-Publish-Key": randomBytes(32).toString("hex") },
    data: { share_id: id, question: title, options: choices },
  });
  expect(response.status()).toBe(201);
  const snapshot: Snapshot = await (await request.get(api)).json();
  return { path: "/p/" + id, api, snapshot };
}

function tally(page: Page) {
  return page.getByRole("complementary", { name: /tally/i });
}

function totalLabel(total: number) {
  return `${total} ${total === 1 ? "vote" : "votes"}`;
}

async function expectCounts(readout: Locator, counts: number[], timeout = 5_000) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  await expect(readout.getByText(totalLabel(total), { exact: true })).toBeVisible({ timeout });
  await expect(readout.getByRole("listitem")).toHaveText(
    choices.map((choice, index) => choice + counts[index]),
  );
}

async function openBallot(page: Page, path: string) {
  await page.goto(path);
  await expectCounts(tally(page), [0, 0]);
}

async function checkVote(page: Page, api: string, name: string, counts: number[], viewers: Page[]) {
  await page.getByRole("radio", { name }).click();
  const confirmation = page.waitForResponse((response) =>
    new URL(response.url()).pathname === api + "/votes" && response.ok(),
  );
  await page.getByRole("button", { name: "Submit vote" }).click();
  // Playwright timestamps the response at the browser, including if the click took time to settle.
  const received = (await confirmation).request().timing();
  const deadline = received.startTime + received.responseStart + 5_000;
  await Promise.all(viewers.map(async (viewer) => {
    await expectCounts(tally(viewer), counts, Math.max(1, deadline - Date.now()));
    expect(Date.now()).toBeLessThanOrEqual(deadline);
  }));
}

async function freezeClock(page: Page) {
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 500));
}

async function holdSnapshots(page: Page, api: string) {
  const requests: Route[] = [];
  await page.route("**" + api, (route) => { requests.push(route); });
  return {
    requests,
    async read(index: number) {
      await expect.poll(() => requests.length, { timeout: 2_000 }).toBeGreaterThan(index);
      return requests[index];
    },
  };
}

async function send(route: Route, snapshot: Snapshot) {
  await route.fulfill({ json: snapshot, headers: { "Cache-Control": "no-store" } });
}

test("independent profiles see confirmed votes within five seconds in every public view", async ({
  page, browser, baseURL, request,
}) => {
  const { path, api } = await publish(request);
  const profiles = await Promise.all(Array.from({ length: 3 }, () =>
    browser.newContext({ baseURL, viewport: page.viewportSize() }),
  ));
  try {
    const blockedProfile = profiles[2];
    await blockedProfile.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        get() { throw new DOMException("Storage blocked", "SecurityError"); },
      });
    });
    const [other, watcher, blocked] = await Promise.all(profiles.map((profile) => profile.newPage()));
    const views = [page, other, watcher, blocked];
    const navigations: Page[] = [];
    await Promise.all(views.map(async (view) => {
      await openBallot(view, path);
      expect(await view.evaluate(() => document.visibilityState)).toBe("visible");
      view.on("framenavigated", (frame) => {
        if (frame === view.mainFrame()) navigations.push(view);
      });
    }));
    await expect(blocked.getByText("Allow this browser to save site data to vote.")).toBeVisible();

    await checkVote(page, api, choices[0], [1, 0], views);
    await expect(page.getByText("Your vote is counted. You chose Saturday morning.")).toBeVisible();
    await checkVote(other, api, choices[1], [1, 1], views);
    await expect(page.getByText("Your vote is counted. You chose Saturday morning.")).toBeVisible();
    await expect(watcher.getByRole("button", { name: "Submit vote" })).toBeEnabled();
    await expect(blocked.getByRole("button", { name: "Submit vote" })).toBeDisabled();
    expect(navigations).toEqual([]);
  } finally {
    await Promise.all(profiles.map((profile) => profile.close()));
  }
});

test("fifty open pages meet the vote deadline using public snapshot traffic", async ({
  page, context, browser, baseURL, request,
}, testInfo) => {
  test.skip(testInfo.project.use.viewport?.width !== 1280, "The 50-page load case runs once per engine.");
  test.setTimeout(90_000);
  const { path, api, snapshot } = await publish(request);
  const separate = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  try {
    const other = await separate.newPage();
    const viewers: Page[] = [page, other];
    const reads = new Map<Page, number>();
    const observe = async (viewer: Page) => {
      viewer.on("response", (response) => {
        if (new URL(response.url()).pathname === api) {
          reads.set(viewer, (reads.get(viewer) ?? 0) + 1);
        }
      });
      await openBallot(viewer, path);
      expect(await viewer.evaluate(() => document.visibilityState)).toBe("visible");
    };
    await Promise.all(viewers.map(observe));
    for (let batch = 0; batch < 6; batch++) {
      const pages = await Promise.all(Array.from({ length: 8 }, () => context.newPage()));
      viewers.push(...pages);
      await Promise.all(pages.map(observe));
    }
    expect(viewers).toHaveLength(50);

    // Wait for every open poll to refresh past its initial snapshot before sampling votes.
    const initialReads = viewers.map((viewer) => reads.get(viewer) ?? 0);
    await expect.poll(() => viewers.every((viewer, index) => (reads.get(viewer) ?? 0) > initialReads[index]),
      { timeout: 5_000 }).toBe(true);
    const traffic = viewers.map((viewer) => viewer.waitForResponse((response) =>
      new URL(response.url()).pathname === api,
    ));
    for (const response of await Promise.all(traffic)) {
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe("no-store");
      expect(response.request().method()).toBe("GET");
      const headers = await response.request().allHeaders();
      expect(headers).not.toHaveProperty("x-vote-marker");
      expect(headers).not.toHaveProperty("x-creator-proof");
      expect(await response.json()).toEqual(snapshot);
    }
    await checkVote(page, api, choices[0], [1, 0], viewers);
    await checkVote(other, api, choices[1], [1, 1], viewers);
  } finally {
    await separate.close();
  }
});

test("staleness starts from the initial success and clears on equal revision with the choice retained", async ({
  page, request,
}) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await send(await held.read(0), snapshot);
  await expectCounts(tally(page), [0, 0]);
  const choice = page.getByRole("radio", { name: choices[1] });
  await choice.click();

  await page.clock.runFor(2_000);
  await (await held.read(1)).fulfill({ status: 503 });
  await page.clock.runFor(2_000);
  await (await held.read(2)).abort("failed");
  await page.clock.runFor(5_999);
  await expect(page.getByText(staleMessage)).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(tally(page).getByRole("status")).toHaveText(staleMessage);
  await expectCounts(tally(page), [0, 0]);
  await expect(choice).toBeChecked();

  await send(await held.read(5), snapshot);
  await expect(page.getByText(staleMessage)).toHaveCount(0);
  await expectCounts(tally(page), [0, 0]);
  await expect(choice).toBeChecked();
});

test("2.5-second overlapping reads make progress and lower revisions cannot reset freshness", async ({
  page, request,
}) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await send(await held.read(0), { ...snapshot, revision: 6 });
  await expectCounts(tally(page), [0, 0]);

  await page.clock.runFor(2_000);
  const earlier = await held.read(1);
  await page.clock.runFor(2_000);
  const later = await held.read(2);
  await page.clock.runFor(500);
  const revision8 = {
    ...snapshot,
    question: "Book swap availability",
    revision: 8,
    options: snapshot.options.map((option) => ({ ...option, count: 4 })),
  };
  const revision7 = { ...snapshot, question: "Older ballot", revision: 7 };
  await send(earlier, revision8);
  const currentQuestion = page.getByRole("heading", { name: revision8.question });
  await expect(currentQuestion).toBeVisible();
  await expectCounts(tally(page), [4, 4]);

  await page.clock.runFor(2_000);
  await send(later, revision7);
  await page.clock.runFor(7_999);
  await expect(page.getByText(staleMessage)).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(tally(page).getByRole("status")).toHaveText(staleMessage);
  await send(await held.read(7), revision7);
  await (await held.read(6)).fulfill({ status: 503 });
  await expect(currentQuestion).toBeVisible();
  await expectCounts(tally(page), [4, 4]);
  await expect(tally(page).getByRole("status")).toHaveText(staleMessage);
  await send(await held.read(5), revision8);
  await expect(page.getByText(staleMessage)).toHaveCount(0);
});

test("a returning tab reads immediately and a current 404 ends the viewer", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await send(await held.read(0), snapshot);
  await expectCounts(tally(page), [0, 0]);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(6_000);
  expect(held.requests).toHaveLength(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const old = await held.read(1);
  await page.clock.runFor(2_000);
  await (await held.read(2)).fulfill({ status: 404 });
  await expect(page.getByRole("heading", { name: unavailable })).toBeVisible();
  await send(old, snapshot);
  await page.clock.runFor(4_000);
  await expect(page.getByRole("heading", { name: unavailable })).toBeVisible();
  await expect(tally(page)).toHaveCount(0);
  expect(held.requests).toHaveLength(3);
});

test("the two-second refresh can load a poll before the entry request finishes", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  const initial = await held.read(0);
  await expect(page.getByRole("status")).toHaveText("Loading poll…");

  await page.clock.runFor(1_999);
  expect(held.requests).toHaveLength(1);
  await page.clock.runFor(1);
  await send(await held.read(1), { ...snapshot, revision: 2 });
  await expectCounts(tally(page), [0, 0]);

  await send(initial, { ...snapshot, question: "Older ballot" });
  await page.clock.runFor(2_000);
  await send(await held.read(2), { ...snapshot, revision: 2 });
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  await expectCounts(tally(page), [0, 0]);
});

test("returning to a tab loads the poll immediately while the entry request is pending", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  });
  await page.goto(path);
  await held.read(0);
  await page.clock.runFor(6_000);
  expect(held.requests).toHaveLength(1);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await send(await held.read(1), snapshot);
  await expectCounts(tally(page), [0, 0]);
});

test("an overlapping read can recover the tally after the entry deadline", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await held.read(0);
  await page.clock.runFor(8_000);
  const overlapping = await held.read(4);
  await page.clock.runFor(2_000);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

  await page.clock.runFor(500);
  await send(overlapping, snapshot);
  await expectCounts(tally(page), [0, 0]);
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("entry service errors keep visible ticks and tab-return recovery active", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  let recovering = false;
  await page.route("**" + api, (route) => recovering ? route.fallback() : route.fulfill({ status: 503 }));
  await page.goto(path);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

  recovering = true;
  await page.clock.runFor(2_000);
  await held.read(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(2_000);
  expect(held.requests).toHaveLength(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await send(await held.read(1), snapshot);
  await expectCounts(tally(page), [0, 0]);
});

test("Retry preserves a snapshot that recovered the poll before the retry rendered", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.route("**" + api, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(path);
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await page.clock.runFor(2_000);
  const recovery = await held.read(0);

  await retry.evaluate((button: HTMLButtonElement) => {
    // Activate Retry just after the recovery queues its render and starts the freshness timer.
    const schedule = window.setTimeout;
    window.setTimeout = new Proxy(schedule, {
      apply(target, receiver, args) {
        if (args[1] === 10_000) {
          window.setTimeout = schedule;
          queueMicrotask(() => button.click());
        }
        return Reflect.apply(target, receiver, args);
      },
    });
  });
  await send(recovery, snapshot);
  await send(await held.read(1), snapshot);
  await expectCounts(tally(page), [0, 0]);
  await expect(retry).toHaveCount(0);
});

test("Retry invalidates a read that was still eligible after the entry deadline", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await held.read(0);
  await page.clock.runFor(8_000);
  const previousAttempt = await held.read(4);
  await page.clock.runFor(2_000);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  const postDeadline = await holdSnapshots(page, api);
  await page.clock.runFor(2_000);
  const afterDeadline = await postDeadline.read(0);

  await page.route("**" + api, (route) => send(route, snapshot), { times: 1 });
  await page.getByRole("button", { name: "Retry" }).click();
  await expectCounts(tally(page), [0, 0]);
  await afterDeadline.fulfill({ status: 404 });
  await send(previousAttempt, { ...snapshot, revision: 2, question: "Previous attempt" });
  await page.clock.runFor(2_000);
  await send(await postDeadline.read(1), snapshot);
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  await expectCounts(tally(page), [0, 0]);
});

test("the tally header shows last known counts and restores its live indicator", async ({ page, request }) => {
  const { path, api, snapshot } = await publish(request);
  const withVotes = {
    ...snapshot,
    options: snapshot.options.map((option) => ({ ...option, count: 625 })),
  };
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  const serveInitial = (route: Route) => send(route, withVotes);
  await page.route("**" + api, serveInitial);
  await page.goto(path);
  await expect(tally(page).getByText("1,250 votes", { exact: true })).toBeVisible();
  await page.unroute("**" + api, serveInitial);
  const header = page.locator("header");
  const liveText = page.viewportSize()?.width === 390 ? "Live · 1,250 votes" : "Live results";
  const live = header.getByText(liveText, { exact: true });
  const lastKnown = header.getByText("Last known · 1,250 votes", { exact: true });

  await page.clock.runFor(10_000);
  await expect(lastKnown).toBeVisible();
  await expect(live).toBeHidden();
  await send(await held.read(4), withVotes);
  await expect(live).toBeVisible();
  await expect(lastKnown).toBeHidden();
});

test("an explicit retry supersedes earlier reads and navigation ends the old view", async ({ page, request }) => {
  const { path, api } = await publish(request);
  const next = await publish(request, "The next poll");
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  const initial = await held.read(0);
  await page.clock.runFor(10_000);
  await expect(page.getByText("Couldn't load the poll. Try again.")).toBeVisible();
  await page.route("**" + api, (route) => route.continue(), { times: 1 });
  await page.getByRole("button", { name: "Retry" }).click();
  await expectCounts(tally(page), [0, 0]);
  await initial.fulfill({ status: 404 });
  const nextReadIndex = held.requests.length;
  await page.clock.runFor(2_000);
  const previousView = await held.read(nextReadIndex);

  await page.goto(next.path);
  await previousView.fulfill({ status: 404 });
  await expect(page.getByRole("heading", { name: "The next poll" })).toBeVisible();
  await expectCounts(tally(page), [0, 0]);
});

test("confirmation refreshes immediately and discards pre-vote reads", async ({ page, request }) => {
  const { path, api } = await publish(request);
  await freezeClock(page);
  const held = await holdSnapshots(page, api);
  await page.goto(path);
  await (await held.read(0)).continue();
  await expectCounts(tally(page), [0, 0]);
  await expect(page.getByRole("button", { name: "Submit vote" })).toBeEnabled();
  await page.clock.runFor(2_000);
  const beforeVote = await held.read(1);
  await page.getByRole("radio", { name: choices[0] }).click();
  await page.getByRole("button", { name: "Submit vote" }).click();
  await expect(page.getByText("Your vote is counted. You chose Saturday morning.")).toBeVisible();
  await (await held.read(2)).continue();
  await expectCounts(tally(page), [1, 0]);
  await beforeVote.fulfill({ status: 404 });
  await page.clock.runFor(2_000);
  await (await held.read(3)).continue();
  await expectCounts(tally(page), [1, 0]);
});
