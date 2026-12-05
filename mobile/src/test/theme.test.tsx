import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Composer } from '../components/Composer';
import { PromptDialog } from '../components/PromptDialog';
import { ConfigScreen } from '../screens/ConfigScreen';
import { CreateBotScreen } from '../screens/CreateBotScreen';
import { palette } from '../ui/tokens';
import { THEMES } from '../visual/themes.js';
import { luminance } from '../visual/inks.js';

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x: number, y: number) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const channels = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
const insets = { top: 24, right: 0, bottom: 34, left: 0 };
const boundary = (node: React.ReactNode) => <SafeAreaInsetsContext.Provider value={insets}>{node}</SafeAreaInsetsContext.Provider>;

describe('U164 默认 deepseek 薄荷绿主题', () => {
  test.each([false, true])('浅/深 accent 均为 #8EE5A1 且前景为深墨色 dark=%s', dark => {
    const p = palette(dark);
    expect(p.accent).toBe('#8EE5A1');
    expect(p.accentInk).toBe('#141414');
    expect(p.accentInk).not.toBe('#ffffff');
  });
  test.each([false, true])('accentText 对背景与 accent 填充对前景对比度 ≥4.5:1 dark=%s', dark => {
    const p = palette(dark);
    const bg = dark ? THEMES.deepseek.dark.bg : THEMES.deepseek.light.bg;
    expect(contrast(p.accentText, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.accent, p.accentInk)).toBeGreaterThanOrEqual(4.5);
  });
  test('浅色 accentText 由 accent 压暗派生，深色即 accent 本身', () => {
    const light = palette(false);
    const dark = palette(true);
    expect(light.accentText).not.toBe(light.accent);
    expect(light.accentText).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.accentText).toBe('#8EE5A1');
  });
  test('浅色 sidebar/bubble 采用浅薄荷参考值，用户气泡保持深色中性', () => {
    expect(THEMES.deepseek.light.sidebar).toBe('#F1FAF3');
    expect(THEMES.deepseek.light.bubble).toBe('#EAF6EE');
    expect(THEMES.deepseek.light.user).toBe('#070707');
    expect(THEMES.deepseek.light.userText).toBe('#fcfcfc');
    expect(contrast(THEMES.deepseek.light.text, THEMES.deepseek.light.bubble)).toBeGreaterThanOrEqual(4.5);
  });
  test.each(['mono', 'paper', 'moonlight'] as const)('%s 主题八色数据不变', themeId => {
    const expected = {
      mono: {
        light: { bg: '#ffffff', sidebar: '#f9f9f9', bubble: '#f0f0f0', card: '#ffffff', text: '#0d0d0d', user: '#0d0d0d', userText: '#ffffff', accent: '#0d0d0d' },
        dark: { bg: '#0f0f0f', sidebar: '#171717', bubble: '#242424', card: '#1c1c1c', text: '#f4f4f4', user: '#f4f4f4', userText: '#0f0f0f', accent: '#f4f4f4' },
      },
      paper: {
        light: { bg: '#faf9f5', sidebar: '#f3f0e8', bubble: '#ebe7dc', card: '#ffffff', text: '#1f1e1b', user: '#2b2a26', userText: '#faf9f5', accent: '#d97757' },
        dark: { bg: '#1f1e1b', sidebar: '#262521', bubble: '#34322d', card: '#2a2925', text: '#f3f0e8', user: '#f3f0e8', userText: '#1f1e1b', accent: '#e08a6d' },
      },
      moonlight: {
        light: { bg: '#f7f9fc', sidebar: '#eef2f8', bubble: '#e5ebf5', card: '#ffffff', text: '#121826', user: '#1e3a8a', userText: '#ffffff', accent: '#1e86ff' },
        dark: { bg: '#0b1020', sidebar: '#10172a', bubble: '#1a2340', card: '#141c33', text: '#e8edf7', user: '#3b6fd8', userText: '#ffffff', accent: '#4f9dff' },
      },
    }[themeId];
    expect(THEMES[themeId].light).toEqual(expected.light);
    expect(THEMES[themeId].dark).toEqual(expected.dark);
  });
  test.each(['deepseek', 'mono', 'paper', 'moonlight'] as const)('%s hover/active/accentLine 由自身 accent 派生', themeId => {
    for (const dark of [false, true]) {
      const p = palette(dark, themeId);
      const rgb = channels(p.accent).join(',');
      expect(p.hover).toBe(`rgba(${rgb},${dark ? 0.16 : 0.1})`);
      expect(p.active).toBe(`rgba(${rgb},${dark ? 0.24 : 0.18})`);
      expect(p.accentLine).toBe(`rgba(${rgb},0.45)`);
    }
  });
  test.each(['deepseek', 'mono', 'paper', 'moonlight'] as const)('%s 浅色 accentText 均满足正文对比度', themeId => {
    const p = palette(false, themeId);
    expect(contrast(p.accentText, THEMES[themeId].light.bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('U164 输入焦点态边框', () => {
  const composerBase = { draft: '正文', onDraft: jest.fn(), onSend: jest.fn(), onCancel: jest.fn(), ready: true, busy: false, canceling: false };
  test('Composer 聚焦边框 accentText，失焦恢复 accentLine', () => {
    render(boundary(<Composer {...composerBase} />));
    const p = palette(false);
    expect(screen.getByTestId('composer-card')).toHaveStyle({ borderColor: p.accentLine });
    fireEvent(screen.getByLabelText('消息'), 'focus');
    expect(screen.getByTestId('composer-card')).toHaveStyle({ borderColor: p.accentText });
    fireEvent(screen.getByLabelText('消息'), 'blur');
    expect(screen.getByTestId('composer-card')).toHaveStyle({ borderColor: p.accentLine });
  });
  test('ConfigScreen PAT 输入聚焦边框 accentText，失焦恢复 line2', () => {
    render(boundary(<ConfigScreen configured={false} busy={false} error={null} onConnect={jest.fn()} onDisconnect={jest.fn()} />));
    const p = palette(false);
    const input = screen.getByLabelText('PAT');
    expect(input).toHaveStyle({ borderColor: p.line2 });
    fireEvent(input, 'focus');
    expect(input).toHaveStyle({ borderColor: p.accentText });
    fireEvent(input, 'blur');
    expect(input).toHaveStyle({ borderColor: p.line2 });
  });
  test('CreateBotScreen 名字输入聚焦边框 accentText，失焦恢复 line2', () => {
    render(boundary(<CreateBotScreen canCreate busy={false} error={null} onClose={jest.fn()} onCreate={jest.fn()} />));
    const p = palette(false);
    const input = screen.getByLabelText('Bot 名字');
    expect(input).toHaveStyle({ borderColor: p.line2 });
    fireEvent(input, 'focus');
    expect(input).toHaveStyle({ borderColor: p.accentText });
    fireEvent(input, 'blur');
    expect(input).toHaveStyle({ borderColor: p.line2 });
  });
  test('PromptDialog 输入聚焦边框 accentText，失焦恢复 line2', () => {
    render(<PromptDialog visible title="重命名" placeholder="新的 Bot 名字" confirmLabel="保存" onConfirm={jest.fn()} onCancel={jest.fn()} />);
    const p = palette(false);
    const input = screen.getByLabelText('重命名');
    expect(input).toHaveStyle({ borderColor: p.line2 });
    fireEvent(input, 'focus');
    expect(input).toHaveStyle({ borderColor: p.accentText });
    fireEvent(input, 'blur');
    expect(input).toHaveStyle({ borderColor: p.line2 });
  });
});