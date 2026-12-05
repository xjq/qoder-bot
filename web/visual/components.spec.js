import { existsSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// U161（设计 D5）：未变组件继续对固定 DS-Bot Source 基线零差异比对；
// 有意变更组件（助手气泡、输入卡）改用独立产品 Target 基线（u161-target 子目录），
// 仅在人工评审新产品外观后于可用捕获环境生成；缺失时显式跳过并注明，
// 不从 QoderBot 首次渲染回填、不放宽阈值、不遮罩。
const sourceNames = ['avatar-grid.png', 'color-grid.png'];
const targetNames = ['assistant-bubble.png', 'composer.png'];
const targetSegment = 'u161-target';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('模拟场景', { exact: true })).toBeVisible();
  await page.getByLabel('Qoder PAT').fill('demo-pat-a');
  await page.getByRole('button', { name: '连接', exact: true }).click();
  await expect(page.getByRole('button', { name: /打开 Bot/ }).first()).toBeVisible();
});

test('原始头像网格和颜色选择器', async ({ page }, testInfo) => {
  for (const name of sourceNames) {
    if (!existsSync(testInfo.snapshotPath(name))) throw new Error(`缺少固定 DS-Bot 源版本组件截图 ${name}；不能从 QoderBot 首次渲染生成还原基线。`);
  }
  await page.getByRole('button', { name: '新建 Bot', exact: true }).click();
  await expect(page.getByRole('group', { name: '头像形状', exact: true })).toHaveScreenshot('avatar-grid.png');
  await expect(page.getByRole('group', { name: '头像颜色', exact: true })).toHaveScreenshot('color-grid.png');
});

test('U161 产品目标气泡和输入卡（独立 Target 基线）', async ({ page }, testInfo) => {
  const missing = targetNames.filter(name => !existsSync(testInfo.snapshotPath(targetSegment, name)));
  test.skip(missing.length > 0, `缺少经人工评审的 U161 产品 Target 基线 ${missing.join(', ')}；须人工评审新外观后在独立捕获环境生成（设计 D5），不从首次渲染回填。`);
  await page.getByRole('button', { name: /打开 Bot/ }).first().click();
  await expect(page.getByRole('textbox', { name: '消息' })).toBeEnabled();
  await expect(page.locator('.bt-bubble').first()).toHaveScreenshot([targetSegment, 'assistant-bubble.png']);
  await expect(page.locator('.dsb-composer[data-composer-card]')).toHaveScreenshot([targetSegment, 'composer.png']);
});
