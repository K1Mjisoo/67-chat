import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';

const publicURL = process.env.LIVE_URL || 'https://k1mjisoo.github.io/67-chat/';
const proxyServer = process.env.LIVE_PROXY;
const roomURL = new URL(publicURL);
roomURL.searchParams.set('room', 'live-check');
roomURL.searchParams.set('name', '联机验收');
const output = fileURLToPath(new URL('../docs/previews/', import.meta.url));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, ...(proxyServer ? { proxy: { server: proxyServer } } : {}) });
const startedAt = new Date().toISOString();
const originalA = `上线验收-A-${randomUUID()}`;
const originalB = `上线验收-B-${randomUUID()}`;
const observedRequestBodies = [];

function observeRequests(page) {
  page.on('request', (request) => {
    if (['POST', 'PUT', 'PATCH'].includes(request.method())) observedRequestBodies.push(request.postData() || '');
  });
}

async function connect(page) {
  await page.goto(roomURL.toString(), { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await expect(page.locator('.connection-badge')).toHaveText('云端已连接', { timeout: 45_000 });
  await expect(page.getByTestId('send-button')).toBeEnabled({ timeout: 15_000 });
}

async function rename(page, nickname) {
  await page.locator('.profile-button').click();
  await page.locator('#nickname-input').fill(nickname);
  await page.getByRole('button', { name: '就叫我这个', exact: true }).click();
  await expect(page.locator('.profile-button')).toHaveAttribute('aria-label', `修改昵称，当前为 ${nickname}`);
}

async function send(page, original) {
  await page.locator('#message-input').fill(original);
  await page.getByTestId('send-button').click();
  await expect(page.locator('#message-input')).toHaveValue('', { timeout: 15_000 });
}

try {
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
  const contextB = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  observeRequests(pageA);
  observeRequests(pageB);
  await Promise.all([connect(pageA), connect(pageB)]);
  await rename(pageA, '上线验收A');
  await rename(pageB, '上线验收B');
  await expect(pageA.locator('[data-testid="online-count"]')).toHaveText('2 位', { timeout: 20_000 });
  await expect(pageB.locator('[data-testid="online-count"]')).toHaveText('2 位', { timeout: 20_000 });

  const initialA = await pageA.locator('[data-testid="chat-message"]').count();
  const initialB = await pageB.locator('[data-testid="chat-message"]').count();
  await send(pageA, originalA);
  await expect(pageA.locator('[data-own="true"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(pageB.locator('[data-testid="chat-message"]')).toHaveCount(initialB + 1, { timeout: 20_000 });
  await expect(pageB.locator('body')).not.toContainText(originalA);
  await expect(pageB.locator('[data-testid="chat-message"] .message-bubble > span').last()).toHaveText('67');

  await send(pageB, originalB);
  await expect(pageA.locator('[data-testid="chat-message"]')).toHaveCount(initialA + 2, { timeout: 20_000 });
  await expect(pageA.locator('body')).not.toContainText(originalB);
  const beforeReload = await pageB.locator('[data-testid="chat-message"]').count();
  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await expect(pageB.locator('.connection-badge')).toHaveText('云端已连接', { timeout: 30_000 });
  await expect(pageB.locator('[data-testid="chat-message"]')).toHaveCount(beforeReload, { timeout: 20_000 });
  expect(await pageB.locator('[data-testid="chat-message"] .message-bubble > span').allTextContents()).toEqual(Array(beforeReload).fill('67'));
  expect(observedRequestBodies.some((body) => body.includes(originalA) || body.includes(originalB))).toBe(false);
  await pageA.screenshot({ path: `${output}/live-desktop.png`, fullPage: true });

  await pageB.close({ runBeforeUnload: true });
  await expect(pageA.locator('[data-testid="online-count"]')).toHaveText('1 位', { timeout: 20_000 });
  await expect(pageA.locator('.member-list')).not.toContainText('上线验收B', { timeout: 20_000 });

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const mobilePage = await mobileContext.newPage();
  observeRequests(mobilePage);
  await connect(mobilePage);
  await expect(mobilePage.getByTestId('send-button')).toBeVisible();
  const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
  await expect(pageA.locator('[data-testid="online-count"]')).toHaveText('2 位', { timeout: 20_000 });
  await mobilePage.screenshot({ path: `${output}/live-mobile.png`, fullPage: true });

  const report = [
    '# 公网共享聊天验收记录', '',
    `- 开始：${startedAt}`, `- 完成：${new Date().toISOString()}`,
    `- 公开网址：${publicURL}`, '- 专用验收房间：联机验收（`live-check`）',
    '- 使用独立浏览器存储身份访问公开 HTTPS 地址，不读取任何 Supabase 密钥。',
    '- 两个独立身份均显示「云端已连接」，在线人数实际为 2。',
    '- A 发送后 B 实时收到 67，B 发送后 A 实时收到 67。',
    '- 两个合成原文均未出现在对方页面或上传请求正文。',
    '- 刷新后消息历史仍一致，所有可见消息正文均为 67。',
    '- 关闭 B 页面后，A 的在线人数恢复为 1。',
    '- 手机视口通过公开网址加载，无横向溢出，发送控件可见，真实在线人数同步为 2。',
    '', '未声称完成实体手机、独立物理网络或完整防刷验收。测试消息为固定 67，保留在专用验收房间。',
  ].join('\n');
  await writeFile(fileURLToPath(new URL('../docs/LIVE-VERIFICATION.md', import.meta.url)), report, 'utf8');
  console.log(JSON.stringify({ live: true, publicURL, room: 'live-check', twoUserSync: true, history: true, presence: true, originalTextUploaded: false, mobileLayout: true }));
} finally {
  await browser.close();
}
