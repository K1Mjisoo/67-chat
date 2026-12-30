import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const STORAGE_PREFIX = 'sixty-seven-chat:v1:';
const DEFAULT_NICKNAME = '六号旅人';
const ANONYMOUS_NICKNAME = '匿名旅人';
const DESKTOP_PROJECT = 'desktop-chromium';
const MOBILE_PROJECT = 'mobile-chromium';

type StoredMessage = {
  id: string;
  room_slug: string;
  nickname: string;
  body: string;
  client_id: string;
  created_at: string;
  is_demo?: boolean;
};

type StoredRoom = {
  slug: string;
  name: string;
  description: string;
  isCustom?: boolean;
};

type ObservedRequest = {
  method: string;
  url: string;
  body: string | null;
};

type SidebarBounds = {
  left: number;
  right: number;
  width: number;
  height: number;
};

const successfulSendAt = new WeakMap<Page, number>();

function draftInput(page: Page): Locator {
  return page.locator('#message-input');
}

function sendButton(page: Page): Locator {
  return page.getByTestId('send-button');
}

function messageRows(page: Page): Locator {
  return page.locator('[data-testid="message-feed"] [data-testid="chat-message"]');
}

function ownMessages(page: Page): Locator {
  return page.locator('[data-testid="message-feed"] [data-testid="chat-message"][data-own="true"]');
}

function localModeBadge(page: Page): Locator {
  return page.getByRole('button', { name: '共享状态：本地预览，查看连接说明', exact: true });
}

async function clearDemoStorage(page: Page): Promise<void> {
  if (page.url() === 'about:blank' || page.isClosed()) return;
  await page.evaluate((prefix) => {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) storage.removeItem(key);
      }
    }
  }, STORAGE_PREFIX);
}

async function openDemo(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '房间消息', exact: true })).toBeVisible();
  await expect(page.locator('.topbar .connection-badge')).toHaveText('本地预览');
  await expect(localModeBadge(page)).toBeVisible();
  await expect(draftInput(page)).toBeVisible();
  await expect(sendButton(page)).toBeEnabled();
  await expect(messageRows(page)).toHaveCount(4);
}

async function readStoredMessages(page: Page, roomSlug: string): Promise<StoredMessage[]> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw === null ? [] : JSON.parse(raw) as StoredMessage[];
  }, `${STORAGE_PREFIX}messages:${roomSlug}`);
}

async function readStoredMessageBodies(page: Page, roomSlug: string): Promise<string[]> {
  return page.evaluate(({ indexKey, entryPrefix }) => {
    const raw = window.localStorage.getItem(indexKey);
    const indexed = raw === null ? [] : JSON.parse(raw) as StoredMessage[];
    const journalBodies: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(entryPrefix)) continue;
      const value = window.localStorage.getItem(key);
      if (value !== null) journalBodies.push((JSON.parse(value) as StoredMessage).body);
    }
    return [...indexed.map((message) => message.body), ...journalBodies];
  }, {
    indexKey: `${STORAGE_PREFIX}messages:${roomSlug}`,
    entryPrefix: `${STORAGE_PREFIX}message:${roomSlug}:`,
  });
}

async function readPresenceIds(page: Page, roomSlug: string): Promise<string[]> {
  return page.evaluate((prefix) => {
    const ids: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const member = JSON.parse(raw) as { client_id?: unknown };
      if (typeof member.client_id === 'string') ids.push(member.client_id);
    }
    return ids;
  }, `${STORAGE_PREFIX}presence:${roomSlug}:`);
}

async function storageContainsText(page: Page, text: string): Promise<boolean> {
  return page.evaluate((needle) => {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.includes(needle) || storage.getItem(key ?? '')?.includes(needle)) return true;
      }
    }
    return false;
  }, text);
}

async function fieldIdsContaining(page: Page, text: string): Promise<string[]> {
  return page.locator('input, textarea').evaluateAll((elements, needle) => elements.flatMap((element) => {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return [];
    return element.value.includes(needle) ? [element.id] : [];
  }), text);
}

async function domContainsTextOutsideTextarea(page: Page, text: string): Promise<boolean> {
  return page.locator('body').evaluate((body, needle) => {
    // React may mirror a controlled textarea's value into its text content.
    // Inspect a copy without the permitted draft field, not the actual page DOM.
    const copy = body.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('textarea').forEach((textarea) => textarea.remove());
    return (copy.textContent ?? '').includes(needle);
  }, text);
}

function observeRequests(page: Page): ObservedRequest[] {
  const requests: ObservedRequest[] = [];
  page.on('request', (request) => {
    const bodyBuffer = request.postDataBuffer();
    requests.push({
      method: request.method(),
      url: request.url(),
      body: request.postData() ?? (bodyBuffer ? bodyBuffer.toString('utf8') : null),
    });
  });
  return requests;
}

async function currentRoomSlug(page: Page): Promise<string> {
  return new URL(page.url()).searchParams.get('room') ?? 'lobby';
}

async function openNavigationIfNeeded(page: Page): Promise<void> {
  const trigger = page.locator('.mobile-menu-trigger');
  if (await trigger.isVisible()) {
    if (await trigger.getAttribute('aria-expanded') === 'false') await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  }
  await expect(page.getByRole('complementary', { name: '主导航', exact: true })).toBeVisible();
}

async function selectRoom(page: Page, name: string, slug: string): Promise<void> {
  await openNavigationIfNeeded(page);
  await page.getByRole('navigation', { name: '聊天房间', exact: true })
    .getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.breadcrumb-room')).toHaveText(name);
  await expect.poll(() => currentRoomSlug(page)).toBe(slug);
  const trigger = page.getByRole('button', { name: '打开房间导航', exact: true });
  if (await trigger.isVisible()) await expect(trigger).toHaveAttribute('aria-expanded', 'false');
}

async function openCreateRoomDialog(page: Page): Promise<Locator> {
  await openNavigationIfNeeded(page);
  await page.getByRole('button', { name: '创建新房间', exact: true }).click();
  return page.getByRole('dialog', { name: '给默契，一个新房间。', exact: true });
}

async function openNicknameDialog(page: Page, currentNickname = DEFAULT_NICKNAME): Promise<Locator> {
  await openNavigationIfNeeded(page);
  await page.getByRole('button', { name: `修改昵称，当前为 ${currentNickname}`, exact: true }).click();
  return page.getByRole('dialog', { name: '在这里，你叫什么？', exact: true });
}

async function closeModalByButton(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

// Demo sends have an 800ms client-side cooldown. Wait for that condition,
// rather than sending immediately and misreading a normal rate-limit notice.
async function submitDraft(page: Page, via: 'button' | 'enter' = 'button'): Promise<Locator> {
  const previousCount = await ownMessages(page).count();
  const previousSend = successfulSendAt.get(page);
  if (previousSend !== undefined) {
    await expect.poll(() => Date.now() - previousSend, {
      message: '等待当前源码的本地发送间隔结束',
      timeout: 3_000,
    }).toBeGreaterThanOrEqual(850);
  }
  await expect(draftInput(page)).toBeEnabled();
  await expect(sendButton(page)).toBeEnabled();
  if (via === 'enter') await draftInput(page).press('Enter');
  else await sendButton(page).click();
  await expect(ownMessages(page)).toHaveCount(previousCount + 1);
  await expect(draftInput(page)).toHaveValue('');
  const sent = ownMessages(page).last();
  await expect(sent).toHaveAttribute('data-room', await currentRoomSlug(page));
  await expect(sent.locator('.message-bubble > span')).toBeVisible();
  await expect.poll(() => sent.locator('.message-bubble > span').textContent()).toBe('67');
  successfulSendAt.set(page, Date.now());
  return sent;
}

async function sendMessage(page: Page, text: string, via: 'button' | 'enter' = 'button'): Promise<Locator> {
  await draftInput(page).fill(text);
  return submitDraft(page, via);
}

async function expectDesktopMessageCount(page: Page, count: number): Promise<void> {
  const counter = page.locator('.room-sidebar [data-testid="message-count"]');
  await expect(counter).toBeVisible();
  await expect.poll(async () => Number.parseInt((await counter.textContent()) ?? '', 10)).toBe(count);
  await expect(counter).toContainText('次 67');
}

async function expectDesktopOnlineCount(page: Page, count: number): Promise<void> {
  const online = page.locator('.room-sidebar [data-testid="online-count"]');
  await expect(online).toBeVisible();
  await expect.poll(async () => Number.parseInt((await online.textContent()) ?? '', 10), {
    timeout: 10_000,
    message: '在线人数应等于当前房间真实打开的本机标签页数',
  }).toBe(count);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  if (await page.locator('.sidebar--open').count()) {
    let previous: SidebarBounds | null = null;
    let stableSince: number | null = null;
    await expect.poll(async () => {
      const sample = await page.evaluate(() => {
        const sidebar = document.querySelector<HTMLElement>('.sidebar--open');
        if (!sidebar) return { bounds: null, animating: false, viewportWidth: document.documentElement.clientWidth };
        const bounds = sidebar.getBoundingClientRect();
        return {
          bounds: { left: bounds.left, right: bounds.right, width: bounds.width, height: bounds.height },
          animating: sidebar.getAnimations().some((animation) => animation.playState === 'running' || animation.pending),
          viewportWidth: document.documentElement.clientWidth,
        };
      });
      const now = Date.now();
      const bounds = sample.bounds;
      if (!bounds || sample.animating || bounds.left < -1 || bounds.right > sample.viewportWidth + 1 || bounds.width <= 0) {
        previous = null;
        stableSince = null;
        return false;
      }
      const stable = previous !== null && (Object.keys(bounds) as (keyof SidebarBounds)[])
        .every((key) => Math.abs(bounds[key] - previous![key]) < 0.5);
      if (!stable) stableSince = now;
      else if (stableSince === null) stableSince = now;
      previous = bounds;
      return now - stableSince >= 120;
    }, {
      message: '等待打开侧栏的动画结束且实际位置稳定，再检查横向溢出',
      timeout: 4_000,
      intervals: [50, 100, 100],
    }).toBe(true);
  }

  const layout = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const documentWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const selectors = [
      '.app-shell', '.workspace', '.topbar', '.chat-column', '.composer',
      '#message-input', '[data-testid="send-button"]', '.sidebar--open',
      '.modal[open]', '.emoji-picker',
    ];
    const clipped: { selector: string; left: number; right: number }[] = [];
    for (const selector of selectors) {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.width > 0 && (bounds.left < -1 || bounds.right > viewportWidth + 1)) {
        clipped.push({ selector, left: bounds.left, right: bounds.right });
      }
    }
    return { viewportWidth, documentWidth, clipped };
  });
  expect(layout.documentWidth, '手机页面不应产生横向溢出').toBeLessThanOrEqual(layout.viewportWidth + 1);
  expect(layout.clipped, '主要操作与打开的侧栏、弹窗应在视口宽度内').toEqual([]);
}

// Every test gets its own browser context, not a shared user's browser profile.
// Extra tabs in the sync tests deliberately share only that test's context.
test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL) throw new Error('Playwright 配置必须提供本机 baseURL。');
  const origin = new URL(baseURL).origin;
  if (new URL(baseURL).hostname !== '127.0.0.1') {
    throw new Error('本套用例仅验收 http://127.0.0.1 上的本地预览。');
  }

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin) {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  // The demo needs no realtime server. Also prevent accidental Supabase
  // WebSocket connections if the build was accidentally given cloud variables.
  await context.routeWebSocket(/.*/, (socket) => {
    void socket.close({ code: 1008, reason: '本地预览 E2E 禁止外部实时连接' }).catch(() => undefined);
  });

  const cleanupPage = await context.newPage();
  await cleanupPage.goto('/', { waitUntil: 'domcontentloaded' });
  await clearDemoStorage(cleanupPage);
  await cleanupPage.close({ runBeforeUnload: true });
});

test.afterEach(async ({ context }) => {
  for (const openPage of context.pages()) {
    await clearDemoStorage(openPage).catch(() => undefined);
  }
  await context.close();
});

test('明确标注本地预览与大厅示例，匿名发送默认关闭', async ({ page }) => {
  await openDemo(page);
  await expect(page.locator('.breadcrumb-room')).toHaveText('大厅');
  await expect(messageRows(page)).toHaveCount(4);
  const rows = await messageRows(page).all();
  for (const row of rows) {
    await expect(row).toHaveAttribute('data-room', 'lobby');
    await expect(row).toHaveAttribute('data-own', 'false');
    await expect(row.locator('.demo-tag')).toHaveText('示例');
  }
  expect(await messageRows(page).locator('.message-bubble > span').allTextContents())
    .toEqual(['67', '67', '67', '67']);
  await expect(page.locator('.example-notice'))
    .toContainText('示例消息，只作界面预览。你的发送仅保存在此浏览器。');
  expect(await readStoredMessages(page, 'lobby')).toEqual([]);
  const anonymousSwitch = page.getByRole('switch', { name: '匿名发送', exact: true });
  await expect(anonymousSwitch).toBeVisible();
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'false');
});

test('空输入与仅空白不发送，显示实际源码提示', async ({ page }) => {
  await openDemo(page);
  const emptyHint = '先写点什么吧，发出之后就会变成 67。';
  await sendButton(page).click();
  await expect(page.getByRole('alert')).toHaveText(emptyHint);
  await expect(ownMessages(page)).toHaveCount(0);
  await expect(messageRows(page)).toHaveCount(4);
  expect(await readStoredMessages(page, 'lobby')).toEqual([]);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), `${STORAGE_PREFIX}messages:lobby`)).toBeNull();

  await draftInput(page).fill(' \n\t ');
  await draftInput(page).press('Enter');
  await expect(page.getByRole('alert')).toHaveText(emptyHint);
  await expect(ownMessages(page)).toHaveCount(0);
  await expect(draftInput(page)).toHaveValue(' \n\t ');
  await expect(messageRows(page)).toHaveCount(4);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), `${STORAGE_PREFIX}messages:lobby`)).toBeNull();
});

test('任意合成敏感原文只在输入框，发送气泡、存储与请求正文均只留下 67', async ({ page }) => {
  const requests = observeRequests(page);
  await openDemo(page);
  const sample = `合成敏感样例-${randomUUID()}：卡号 0000-0000-0000-0067；请勿泄露 <img src=x onerror="window.__privacyDraftInjected=true">`;
  await draftInput(page).fill(sample);
  await expect(draftInput(page)).toHaveValue(sample);
  expect(await fieldIdsContaining(page, sample)).toEqual(['message-input']);
  expect(await storageContainsText(page, sample)).toBe(false);
  expect(await domContainsTextOutsideTextarea(page, sample)).toBe(false);

  await submitDraft(page);
  await expect(page.locator('[data-testid="message-feed"]')).not.toContainText(sample);
  await expect(page.locator('body')).not.toContainText(sample);
  expect(await fieldIdsContaining(page, sample)).toEqual([]);
  expect(await storageContainsText(page, sample)).toBe(false);
  expect(await page.evaluate(() => '__privacyDraftInjected' in window)).toBe(false);
  const stored = await readStoredMessages(page, 'lobby');
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ room_slug: 'lobby', body: '67' });
  expect(stored[0].is_demo).toBeUndefined();
  // Check both the existing room index and the immutable per-message journal.
  expect(await readStoredMessageBodies(page, 'lobby')).toEqual(['67', '67']);
  expect(requests.some((request) => request.url.includes(sample))).toBe(false);
  expect(requests.some((request) => request.body?.includes(sample) ?? false),
    '任何请求 body 均不得含发送前的原文').toBe(false);
  expect(requests.filter((request) => ['POST', 'PUT', 'PATCH'].includes(request.method)),
    '本地预览发送不得创建网络上传请求').toEqual([]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(ownMessages(page)).toHaveCount(1);
  await expect.poll(() => ownMessages(page).locator('.message-bubble > span').textContent()).toBe('67');
  await expect(draftInput(page)).toHaveValue('');
  expect(await storageContainsText(page, sample)).toBe(false);
  expect(requests.some((request) => request.body?.includes(sample) ?? false)).toBe(false);
});

test('我的消息过滤保留本人普通与匿名消息，排除示例', async ({ page }) => {
  await openDemo(page);
  const allTab = page.getByRole('tab', { name: '全部消息', exact: true });
  const mineTab = page.getByRole('tab', { name: '我的消息', exact: true });
  await expect(allTab).toHaveAttribute('aria-selected', 'true');
  await expect(mineTab).toHaveAttribute('aria-selected', 'false');
  await sendMessage(page, `自己的合成原文-${randomUUID()}`);

  const anonymousSwitch = page.getByRole('switch', { name: '匿名发送', exact: true });
  await anonymousSwitch.click();
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'true');
  await sendMessage(page, `匿名发送的合成原文-${randomUUID()}`);
  await expect(page.locator('.sr-only')).toHaveText(`当前身份：${ANONYMOUS_NICKNAME}。`);
  const stored = await readStoredMessages(page, 'lobby');
  expect(stored.map((message) => message.body)).toEqual(['67', '67']);
  expect(stored[1].nickname).toBe(ANONYMOUS_NICKNAME);

  await mineTab.click();
  await expect(mineTab).toHaveAttribute('aria-selected', 'true');
  await expect(allTab).toHaveAttribute('aria-selected', 'false');
  await expect(messageRows(page)).toHaveCount(2);
  await expect(ownMessages(page)).toHaveCount(2);
  await expect(page.locator('[data-testid="message-feed"] .demo-tag')).toHaveCount(0);
  for (const row of await messageRows(page).all()) await expect(row).toHaveAttribute('data-own', 'true');

  await allTab.click();
  await expect(messageRows(page)).toHaveCount(6);
  await expect(ownMessages(page)).toHaveCount(2);
  await expect(page.locator('[data-testid="message-feed"] .demo-tag')).toHaveCount(4);
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'true');
});

test('Enter 发送并清空草稿，Shift+Enter 只换行不发送', async ({ page }) => {
  await openDemo(page);
  const firstLine = `第一行合成原文-${randomUUID()}`;
  const secondLine = `第二行合成原文-${randomUUID()}`;
  await draftInput(page).fill(firstLine);
  await draftInput(page).press('Shift+Enter');
  await draftInput(page).pressSequentially(secondLine);
  await expect(draftInput(page)).toHaveValue(`${firstLine}\n${secondLine}`);
  await expect(ownMessages(page)).toHaveCount(0);
  expect(await readStoredMessages(page, 'lobby')).toEqual([]);

  await submitDraft(page, 'enter');
  await expect(ownMessages(page)).toHaveCount(1);
  await expect(messageRows(page)).toHaveCount(5);
  await expect(page.locator('[data-testid="message-feed"]')).not.toContainText(firstLine);
  await expect(page.locator('[data-testid="message-feed"]')).not.toContainText(secondLine);
  expect((await readStoredMessages(page, 'lobby'))[0].body).toBe('67');
});

test('房间切换与切回不串消息，清除草稿并重置消息筛选', async ({ page }) => {
  await openDemo(page);
  const lobbyText = `大厅的合成原文-${randomUUID()}`;
  await sendMessage(page, lobbyText);
  const lobbyMessageId = (await readStoredMessages(page, 'lobby'))[0].id;
  await page.getByRole('tab', { name: '我的消息', exact: true }).click();
  await expect(messageRows(page)).toHaveCount(1);

  await selectRoom(page, '深夜电台', 'night');
  await expect(page.getByRole('tab', { name: '全部消息', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(messageRows(page)).toHaveCount(3);
  await expect(ownMessages(page)).toHaveCount(0);
  await expect(draftInput(page)).toHaveValue('');
  expect(await messageRows(page).evaluateAll((rows) => rows.every((row) => row.getAttribute('data-room') === 'night'))).toBe(true);
  await expect(page.locator('body')).not.toContainText(lobbyText);

  const nightText = `深夜电台的合成原文-${randomUUID()}`;
  await sendMessage(page, nightText);
  expect(await readStoredMessages(page, 'night')).toHaveLength(1);
  await selectRoom(page, '脑洞广场', 'ideas');
  await expect(messageRows(page)).toHaveCount(3);
  await expect(ownMessages(page)).toHaveCount(0);
  expect(await messageRows(page).evaluateAll((rows) => rows.every((row) => row.getAttribute('data-room') === 'ideas'))).toBe(true);
  expect(await readStoredMessages(page, 'ideas')).toEqual([]);

  await draftInput(page).fill('切换房间时不能带走的草稿');
  await selectRoom(page, '大厅', 'lobby');
  await expect(draftInput(page)).toHaveValue('');
  await expect(messageRows(page)).toHaveCount(5);
  await expect(ownMessages(page)).toHaveCount(1);
  expect(await messageRows(page).evaluateAll((rows) => rows.every((row) => row.getAttribute('data-room') === 'lobby'))).toBe(true);
  expect((await readStoredMessages(page, 'lobby'))[0].id).toBe(lobbyMessageId);
  await expect(page.locator('body')).not.toContainText(nightText);
  await selectRoom(page, '深夜电台', 'night');
  await expect(ownMessages(page)).toHaveCount(1);
  await expect(messageRows(page)).toHaveCount(4);
  await expect(page.locator('body')).not.toContainText(lobbyText);
});

test('创建房间支持取消、空名提示、创建后仅本机保存并保留消息', async ({ page }) => {
  await openDemo(page);
  let dialog = await openCreateRoomDialog(page);
  await expect(dialog.getByText('本地创建的房间保存在当前浏览器。完成共享连接并上线后，新建的房间才能被朋友访问。', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '创建房间', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('房间需要一个名字。');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const roomName = `本机房间-${randomUUID().slice(0, 8)}`;
  const description = '仅用于本机预览的合成房间。';
  dialog = await openCreateRoomDialog(page);
  await dialog.locator('#room-name-input').fill(roomName);
  await dialog.locator('#room-description-input').fill(description);
  await dialog.getByRole('button', { name: '创建房间', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.breadcrumb-room')).toHaveText(roomName);
  const slug = await currentRoomSlug(page);
  expect(slug).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
  expect(new URL(page.url()).searchParams.get('name')).toBe(roomName);
  await expect(page.locator('.room-description')).toHaveText(description);
  await expect(messageRows(page)).toHaveCount(0);
  await expect(ownMessages(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '第一声 67，等你来说。', exact: true })).toBeVisible();
  const savedRoomButton = page.locator('aside.sidebar .room-nav button')
    .filter({ has: page.getByText(roomName, { exact: true }) });
  await expect(savedRoomButton).toHaveCount(1);
  await expect(savedRoomButton).toHaveAttribute('aria-current', 'page');
  if (await page.locator('.mobile-menu-trigger').isVisible()) {
    await expect(page.locator('aside.sidebar')).toHaveAttribute('aria-hidden', 'true');
    await openNavigationIfNeeded(page);
    await expect(page.getByRole('navigation', { name: '聊天房间', exact: true })
      .getByRole('button', { name: roomName, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.mobile-menu-trigger')).toHaveAttribute('aria-expanded', 'false');
  }
  const rooms = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? '[]') as StoredRoom[], `${STORAGE_PREFIX}rooms`);
  expect(rooms).toHaveLength(1);
  expect(rooms[0]).toMatchObject({ slug, name: roomName, description, isCustom: true });

  await sendMessage(page, `新房间里的合成原文-${randomUUID()}`);
  await expect(messageRows(page)).toHaveCount(1);
  await expect.poll(() => readStoredMessages(page, slug)).toHaveLength(1);
  expect((await readStoredMessages(page, slug))[0].body).toBe('67');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.breadcrumb-room')).toHaveText(roomName);
  await expect(ownMessages(page)).toHaveCount(1);
  await expect(page.locator('.room-description')).toHaveText(description);
  await selectRoom(page, '大厅', 'lobby');
  await expect(ownMessages(page)).toHaveCount(0);
  await expect(messageRows(page)).toHaveCount(4);
  await selectRoom(page, roomName, slug);
  await expect(ownMessages(page)).toHaveCount(1);
  await expect(messageRows(page)).toHaveCount(1);
});

test('昵称弹窗支持空白校验、取消与修改，普通和匿名发送使用真实昵称', async ({ page }) => {
  await openDemo(page);
  const anonymousSwitch = page.getByRole('switch', { name: '匿名发送', exact: true });
  await anonymousSwitch.click();
  let dialog = await openNicknameDialog(page);
  await expect(dialog.locator('#nickname-input')).toHaveValue(DEFAULT_NICKNAME);
  await dialog.locator('#nickname-input').fill('   ');
  await dialog.getByRole('button', { name: '就叫我这个', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('给自己起个昵称吧。');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'true');

  const newNickname = `测试旅人-${randomUUID().slice(0, 8)}`;
  dialog = await openNicknameDialog(page);
  await dialog.locator('#nickname-input').fill(newNickname);
  await dialog.getByRole('button', { name: '就叫我这个', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const profileButton = page.locator('aside.sidebar .profile-button');
  await expect(profileButton).toHaveCount(1);
  await expect(profileButton).toHaveAttribute('aria-label', `修改昵称，当前为 ${newNickname}`);
  if (await page.locator('.mobile-menu-trigger').isVisible()) {
    await expect(page.locator('aside.sidebar')).toHaveAttribute('aria-hidden', 'true');
    await openNavigationIfNeeded(page);
    await expect(page.getByRole('button', { name: `修改昵称，当前为 ${newNickname}`, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.mobile-menu-trigger')).toHaveAttribute('aria-expanded', 'false');
  }
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.sr-only')).toHaveText(`当前身份：${newNickname}。`);
  await sendMessage(page, `修改昵称后的合成原文-${randomUUID()}`);
  expect((await readStoredMessages(page, 'lobby'))[0].nickname).toBe(newNickname);

  await anonymousSwitch.click();
  await sendMessage(page, `开启匿名后的合成原文-${randomUUID()}`);
  const stored = await readStoredMessages(page, 'lobby');
  expect(stored.map((message) => message.body)).toEqual(['67', '67']);
  expect(stored[1].nickname).toBe(ANONYMOUS_NICKNAME);
  dialog = await openNicknameDialog(page, newNickname);
  await expect(dialog.locator('#nickname-input')).toHaveValue(newNickname);
  await closeModalByButton(dialog);
  await expect(anonymousSwitch).toHaveAttribute('aria-checked', 'true');
});

test('表情可打开、加入草稿、切换关闭与外部点击关闭，发送仍严格为 67', async ({ page }) => {
  await openDemo(page);
  const emojiButton = page.getByRole('button', { name: '选择表情', exact: true });
  await expect(emojiButton).toHaveAttribute('aria-expanded', 'false');
  await emojiButton.click();
  const picker = page.locator('.emoji-picker');
  await expect(picker).toBeVisible();
  await expect(emojiButton).toHaveAttribute('aria-expanded', 'true');
  const initialDraft = `表情草稿-${randomUUID()}`;
  await draftInput(page).fill(initialDraft);
  await picker.getByRole('button', { name: '添加 🙂', exact: true }).click();
  await expect(draftInput(page)).toHaveValue(`${initialDraft}🙂`);
  await expect(picker).toHaveCount(0);
  await expect(draftInput(page)).toBeFocused();

  await emojiButton.click();
  await picker.getByRole('button', { name: '添加 67', exact: true }).click();
  await expect(draftInput(page)).toHaveValue(`${initialDraft}🙂67`);
  await expect(ownMessages(page)).toHaveCount(0);
  expect(await readStoredMessages(page, 'lobby')).toEqual([]);
  await emojiButton.click();
  await expect(picker).toBeVisible();
  await emojiButton.click();
  await expect(picker).toHaveCount(0);
  await emojiButton.click();
  await page.getByRole('heading', { name: '房间消息', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await sendMessage(page, `${initialDraft}🙂67`);
  await expect(ownMessages(page).locator('.message-bubble > span')).toHaveText('67');
  expect((await readStoredMessages(page, 'lobby'))[0].body).toBe('67');
});

test('邀请窗口显示本机 URL 与不能公开访问的实际提示，并可关闭', async ({ page }) => {
  await openDemo(page);
  const inviteButton = page.getByRole('button', { name: '邀请朋友', exact: true });
  await inviteButton.click();
  const dialog = page.getByRole('dialog', { name: '把这份 67，传给朋友。', exact: true });
  await expect(dialog).toBeVisible();
  const shareInput = dialog.locator('#share-link');
  await expect(shareInput).toHaveAttribute('readonly', '');
  await expect(shareInput).toHaveValue(page.url());
  expect(new URL(await shareInput.inputValue()).hostname).toBe('127.0.0.1');
  await expect(dialog.getByText('当前是本机地址，朋友还不能通过这个链接访问。上线后，请使用公开网址分享。', { exact: true })).toBeVisible();
  await closeModalByButton(dialog);

  await inviteButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('使用指南、关于 67 与共享连接说明的窗口均可关闭', async ({ page }) => {
  await openDemo(page);
  await openNavigationIfNeeded(page);
  await page.getByRole('button', { name: '使用指南', exact: true }).click();
  const help = page.getByRole('dialog', { name: '没什么需要学的。', exact: true });
  await expect(help).toBeVisible();
  await help.getByRole('button', { name: '懂了，去说一句 67', exact: true }).click();
  await expect(help).toHaveCount(0);

  await openNavigationIfNeeded(page);
  await page.getByRole('button', { name: '关于 67', exact: true }).click();
  const about = page.getByRole('dialog', { name: '一个有点奇怪，也刚刚好的聊天室。', exact: true });
  await expect(about).toBeVisible();
    await expect(about.getByText('发送前，只保留 67', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(about).toHaveCount(0);

  await localModeBadge(page).click();
  const connection = page.getByRole('dialog', { name: '让所有人，看见同一句 67。', exact: true });
  await expect(connection).toBeVisible();
  await expect(connection.getByText('尚未配置共享数据库，现在仅能在本机预览。', { exact: true })).toBeVisible();
  await closeModalByButton(connection);
});

test.describe('仅桌面项目：同一 context 的本机标签页', () => {
  test('两个 page 同步本机 67 与真实在线人数，换房不串消息，关闭页移除在线身份', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name !== DESKTOP_PROJECT,
      '本机多标签页同步只运行在 desktop-chromium，不重复在手机项目运行。');
    await openDemo(page);
    await expectDesktopMessageCount(page, 4);
    await expectDesktopOnlineCount(page, 1);
    const second = await context.newPage();
    try {
      await openDemo(second);
      await expectDesktopOnlineCount(page, 2);
      await expectDesktopOnlineCount(second, 2);
      expect(await readPresenceIds(page, 'lobby')).toHaveLength(2);
      expect(new Set(await readPresenceIds(page, 'lobby')).size).toBe(2);
      await expect(page.locator('.room-sidebar .stats-footnote')).toHaveText('本机在线 · 示例消息不计入人数');

      const firstText = `同一 context 的同步合成原文-${randomUUID()}`;
      await draftInput(page).fill(firstText);
      await expect(second.locator('body')).not.toContainText(firstText);
      await submitDraft(page);
      await expect(ownMessages(second)).toHaveCount(1);
      await expect(messageRows(second)).toHaveCount(5);
      await expect(ownMessages(second).locator('.message-bubble > span')).toHaveText('67');
      await expect(second.locator('body')).not.toContainText(firstText);
      expect(await readStoredMessages(second, 'lobby')).toHaveLength(1);
      await expectDesktopMessageCount(page, 5);
      await expectDesktopMessageCount(second, 5);
      await expectDesktopOnlineCount(page, 2);

      // Four examples plus one sent message must still mean exactly two tabs online.
      await selectRoom(second, '深夜电台', 'night');
      await expect(messageRows(second)).toHaveCount(3);
      await expect(ownMessages(second)).toHaveCount(0);
      await expectDesktopOnlineCount(page, 1);
      await expectDesktopOnlineCount(second, 1);
      const secondText = `大厅第二条同步合成原文-${randomUUID()}`;
      await sendMessage(page, secondText);
      await expect(ownMessages(page)).toHaveCount(2);
      await expect(messageRows(page)).toHaveCount(6);
      await expect(messageRows(second)).toHaveCount(3);
      await expect(ownMessages(second)).toHaveCount(0);
      await expect(second.locator('body')).not.toContainText(secondText);
      expect(await readStoredMessages(second, 'night')).toEqual([]);

      await selectRoom(second, '大厅', 'lobby');
      await expect(ownMessages(second)).toHaveCount(2);
      await expect(messageRows(second)).toHaveCount(6);
      const ids = (await readStoredMessages(second, 'lobby')).map((message) => message.id);
      expect(new Set(ids).size).toBe(2);
      await expectDesktopOnlineCount(page, 2);
      await expectDesktopOnlineCount(second, 2);

      await second.close({ runBeforeUnload: true });
      await expectDesktopOnlineCount(page, 1);
      await expect.poll(async () => (await readPresenceIds(page, 'lobby')).length).toBe(1);
      await expect(ownMessages(page)).toHaveCount(2);
    } finally {
      if (!second.isClosed()) await second.close({ runBeforeUnload: true });
    }
  });

  test('BroadcastChannel 不可用时，storage 事件仍同步本机消息且不重复', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name !== DESKTOP_PROJECT,
      'storage 回退同步只运行在 desktop-chromium。');
    const disableBroadcastChannel = async (target: Page) => {
      await target.addInitScript(() => {
        Object.defineProperty(window, 'BroadcastChannel', {
          configurable: true,
          writable: true,
          value: undefined,
        });
      });
    };
    await disableBroadcastChannel(page);
    await openDemo(page);
    expect(await page.evaluate(() => typeof window.BroadcastChannel)).toBe('undefined');
    const second = await context.newPage();
    try {
      await disableBroadcastChannel(second);
      await openDemo(second);
      expect(await second.evaluate(() => typeof window.BroadcastChannel)).toBe('undefined');
      await expectDesktopOnlineCount(page, 2);
      await sendMessage(page, `storage 同步的合成原文-${randomUUID()}`);
      const firstId = (await readStoredMessages(page, 'lobby'))[0].id;
      await expect(ownMessages(second)).toHaveCount(1);
      expect((await readStoredMessages(second, 'lobby'))[0].id).toBe(firstId);

      await sendMessage(page, `storage 第二次同步的合成原文-${randomUUID()}`);
      await expect(ownMessages(second)).toHaveCount(2);
      const beforeReload = (await readStoredMessages(second, 'lobby')).map((message) => message.id);
      await second.reload({ waitUntil: 'domcontentloaded' });
      await expect(ownMessages(second)).toHaveCount(2);
      expect((await readStoredMessages(second, 'lobby')).map((message) => message.id)).toEqual(beforeReload);
      expect(new Set(beforeReload).size).toBe(2);
      expect(await ownMessages(second).locator('.message-bubble > span').allTextContents()).toEqual(['67', '67']);
      await expectDesktopMessageCount(second, 6);
      await expectDesktopOnlineCount(second, 2);

      await second.close({ runBeforeUnload: true });
      await expectDesktopOnlineCount(page, 1);
    } finally {
      if (!second.isClosed()) await second.close({ runBeforeUnload: true });
    }
  });
});

test.describe('仅手机项目：响应式布局', () => {
  test('手机布局无横向溢出，可打开侧栏切房间与查看并关闭在线状态', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== MOBILE_PROJECT,
      '侧栏与溢出检查只运行在 mobile-chromium。');
    await openDemo(page);
    await expectNoHorizontalOverflow(page);
    const menuTrigger = page.getByRole('button', { name: '打开房间导航', exact: true });
    await expect(menuTrigger).toBeVisible();
    await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
    await menuTrigger.click();
    await expect(page.locator('.mobile-menu-trigger')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('aside.sidebar')).toHaveClass(/sidebar--open/);
    await expectNoHorizontalOverflow(page);

    await selectRoom(page, '深夜电台', 'night');
    await expect(page.locator('aside.sidebar')).not.toHaveClass(/sidebar--open/);
    await expect(messageRows(page)).toHaveCount(3);
    await expect(ownMessages(page)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: '查看房间在线状态', exact: true }).click();
    const roomInfo = page.getByRole('dialog', { name: '房间里的此刻', exact: true });
    await expect(roomInfo).toBeVisible();
    await expect(roomInfo.getByTestId('online-count')).toHaveText('1 位');
    await expect.poll(async () => Number.parseInt((await roomInfo.getByTestId('message-count').textContent()) ?? '', 10)).toBe(3);
    await expect(roomInfo.getByText('本机在线 · 示例消息不计入人数', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await roomInfo.getByRole('button', { name: '关闭房间信息', exact: true }).click();
    await expect(roomInfo).toHaveCount(0);

    await menuTrigger.click();
    await expect(page.locator('.mobile-menu-trigger')).toHaveAttribute('aria-expanded', 'true');
    const createDialog = await openCreateRoomDialog(page);
    await expect(createDialog).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await createDialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(createDialog).toHaveCount(0);
    await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.breadcrumb-room')).toHaveText('深夜电台');
    await expectNoHorizontalOverflow(page);
  });
});
