import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

// Use an already installed Chrome, avoiding a separate headless-shell download.
export default defineConfig({
  ...baseConfig,
  use: {
    ...baseConfig.use,
    launchOptions: { channel: 'chrome' },
  },
});
