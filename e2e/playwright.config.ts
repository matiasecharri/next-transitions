import { defineConfig, devices } from "@playwright/test";

// Chrome and Edge use the installed browsers. The other engines need
// `npx playwright install firefox webkit`, then `ALL_BROWSERS=1 npm test`.
const engines = process.env.ALL_BROWSERS
  ? [
      { name: "firefox", use: devices["Desktop Firefox"] },
      { name: "webkit", use: devices["Desktop Safari"] },
      { name: "ios", use: devices["iPhone 15"] },
    ]
  : [];

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  reporter: "list",
  use: { baseURL: "http://localhost:4310" },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    { name: "edge", use: { ...devices["Desktop Edge"], channel: "msedge" } },
    { name: "chrome-mobile", use: { ...devices["Pixel 7"], channel: "chrome" } },
    ...engines,
  ],
  webServer: {
    command: "npm start",
    url: "http://localhost:4310/base",
    reuseExistingServer: false,
  },
});
