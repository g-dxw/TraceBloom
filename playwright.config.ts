import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './tests/playwright',
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: 1,
    reporter: 'line',
    use: {
        baseURL: process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180',
        trace: process.env.CI ? 'retain-on-failure' : 'on-first-retry',
    },
    projects: [{
        name: 'components',
        testMatch: /components\/.*\.spec\.ts/,
        use: { ...devices['Desktop Chrome'] },
    }],
});
