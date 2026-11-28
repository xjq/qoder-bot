import { existsSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const names = ['avatar-grid.png', 'color-grid.png', 'assistant-bubble.png', 'composer.png'];

test.beforeEach(async ({ page }, testInfo) => {
  for (const name of names) {
    if (!existsSync(testInfo.snapshotPath(name))) throw new Error(`缺少固定 DS-Bot 源版本组件截图 ${name}；不能从 QoderBot 首次渲染生成还原基线。`);
  }
  await page.goto('/');
  await expect(page.getByText('模拟场景', { exact: true })).toBeVisible();
  await page.getByLabel('Qoder PAT').fill('demo-pat-a');
  await page.getByRole('button', { name: '连接', exact: true }).click();
  await expect(page.getByRole('button', { name: /打开 Bot/ }).first()).toBeVisible();
});

test('原始头像网格和颜色选择器', async ({ page }) => {
  await page.getByRole('button', { name: '新建 Bot', exact: true }).click();
  await expect(page.getByRole('group', { name: '头像形状', exact: true })).toHaveScreenshot('avatar-grid.png');
  await expect(page.getByRole('group', { name: '头像颜色', exact: true })).toHaveScreenshot('color-grid.png');
});

test('原始消息气泡和输入框', async ({ page }) => {
  await page.getByRole('button', { name: /打开 Bot/ }).first().click();
  await expect(page.getByRole('textbox', { name: '消息' })).toBeEnabled();
  await expect(page.locator('.bt-bubble').first()).toHaveScreenshot('assistant-bubble.png');
  await expect(page.locator('.dsb-composer[data-composer-card]')).toHaveScreenshot('composer.png');
});
