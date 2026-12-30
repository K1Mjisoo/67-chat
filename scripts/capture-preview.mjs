import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const baseURL = process.env.PREVIEW_URL || 'http://127.0.0.1:4173';
const output = fileURLToPath(new URL('../docs/previews/', import.meta.url));
await mkdir(output, { recursive: true });

// A new headless browser profile, never the user's open browser or accounts.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
  await desktop.goto(baseURL, { waitUntil: 'networkidle' });
  await expect(desktop.getByRole('heading', { name: '房间消息', exact: true })).toBeVisible();
  await desktop.locator('#message-input').fill('设计预览：这句话发出后只会变成 67。');
  await desktop.getByTestId('send-button').click();
  await expect(desktop.locator('[data-own="true"] .message-bubble > span')).toHaveText('67');
  await desktop.screenshot({ path: `${output}/desktop.png`, fullPage: true });

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await mobile.goto(baseURL, { waitUntil: 'networkidle' });
  await expect(mobile.getByTestId('send-button')).toBeVisible();
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (overflow) throw new Error('Mobile layout has horizontal overflow');
  await mobile.screenshot({ path: `${output}/mobile.png`, fullPage: true });
  await mobile.setViewportSize({ width: 390, height: 568 });
  await expect(mobile.getByTestId('send-button')).toBeVisible();
  await mobile.screenshot({ path: `${output}/mobile-compact.png`, fullPage: true });
  console.log('Captured desktop, mobile and compact mobile previews.');
} finally {
  await browser.close();
}
