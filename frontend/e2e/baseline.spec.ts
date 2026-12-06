import { expect, test } from "@playwright/test";

test("the production home loads directly and routes database readiness", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Quick Poll");
  expect([390, 1280]).toContain(page.viewportSize()?.width);

  const health = await page.request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(health.headers()["cache-control"]).toContain("no-store");
  expect(await health.json()).toEqual({ status: "ok" });
});

test("the public origin reports the same uncached packaged revisions", async ({
  request,
}) => {
  for (const path of ["/version", "/api/version"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(await response.json()).toEqual({ sha: process.env.RELEASE_SHA });
  }
});
