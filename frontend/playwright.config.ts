import { defineConfig } from "@playwright/test";

const selectedBrowser = process.env.E2E_BROWSER ?? "chromium";
if (selectedBrowser !== "chromium" && selectedBrowser !== "firefox" && selectedBrowser !== "webkit") {
  throw new Error("E2E_BROWSER must be chromium, firefox, or webkit");
}

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: process.env.PUBLIC_ORIGIN },
  projects: [390, 1280].map((width) => ({
    name: `${selectedBrowser}-${width}`,
    use: { browserName: selectedBrowser, viewport: { width, height: 900 } },
  })),
});
