import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { HomeScreen } from '../screens/HomeScreen';
import { ThemeContext, palette } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const bot = { id: 'bot-1', name: '小星', avatar, group: null };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };

function fakeOwner() {
  const owner = {
    listBots: jest.fn().mockResolvedValue({ data: { items: [bot], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    newOperationId: jest.fn(() => '22222222-2222-4222-8222-222222222222'),
    renameBot: jest.fn(),
    checkBotName: jest.fn(),
    moveBot: jest.fn(),
    checkBotGroup: jest.fn(),
    archiveBot: jest.fn(),
    getBot: jest.fn(),
    createBot: jest.fn(),
  };
  return owner as unknown as BusinessOwner & typeof owner;
}

const renderHome = (owner: BusinessOwner, onOpenChat = jest.fn()) => render(
  <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
    <ThemeContext.Provider value={{ dark: false, p: palette(false) }}>
      <HomeScreen owner={owner} revision="r1" onOpenChat={onOpenChat} onOpenConfig={jest.fn()} />
    </ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>,
);

describe('HomeScreen bot management', () => {
  test('lists bots and opens a chat without pending unknowns', async () => {
    const owner = fakeOwner();
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('选择 小星'));
    expect(onOpenChat).toHaveBeenCalledWith(bot);
  });

  test('renames a bot through the dialog and updates the row', async () => {
    const owner = fakeOwner();
    owner.renameBot.mockResolvedValueOnce({
      data: { bot: { ...bot, name: '新名字' } }, revision: 'r1',
    });
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '新名字');
    fireEvent.press(screen.getByLabelText('保存'));
    await waitFor(() => expect(owner.renameBot).toHaveBeenCalledWith('bot-1', '新名字'));
    await screen.findByText('新名字');
  });

  test('unknown rename keeps the bot blocked until it is checked', async () => {
    const owner = fakeOwner();
    owner.renameBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '待确认');
    fireEvent.press(screen.getByLabelText('保存'));
    await screen.findByText('结果待确认，点击管理并核对');
    fireEvent.press(screen.getByLabelText('取消'));
    fireEvent.press(screen.getByLabelText('核对 小星（只读）'));
    expect(screen.getByText(/该 Bot 有结果待确认/)).toBeTruthy();
  });

  test('archives only after explicit confirmation', async () => {
    const owner = fakeOwner();
    owner.archiveBot.mockResolvedValueOnce({ data: { botId: 'bot-1', archived: true }, revision: 'r1' });
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('归档'));
    expect(screen.getByText('归档 小星')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('确认归档'));
    await waitFor(() => expect(owner.archiveBot).toHaveBeenCalledWith('bot-1'));
    await waitFor(() => expect(screen.queryByText('小星')).toBeNull());
  });
});