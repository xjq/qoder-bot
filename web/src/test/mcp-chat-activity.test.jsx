import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App.jsx';
import { server } from './mock-server.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { initialChatState, chatReducer, mergeMcpActivities } from '../chat-state.js';
import { checkedEvent } from '../sse.js';

// Issue #149: GitHub MCP calls in the chat (sanitized status rows) and their pure state logic.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  resetMockState('normal');
  vi.stubEnv('MODE', 'mock');
});
afterEach(() => { server.resetHandlers(); resetMockState('normal'); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const STAR = '星星助手 A';
const use = { type: 'mcp.tool_use', sessionId: 'sess', eventId: 'evt_use', callId: 'call_1', serviceId: 'github',
  serverName: 'qoderbot_github', toolName: 'search_issues', status: 'running', createdAt: null };
const result = { type: 'mcp.tool_result', sessionId: 'sess', eventId: 'evt_result', callId: 'call_1', serviceId: null,
  status: 'completed', errorCategory: null, createdAt: null };

describe('MCP 活动状态的合并（chat-state）', () => {
  it('同一调用只保留一条记录：结果帧补全调用帧，重放不会重新打开已完成的调用', () => {
    let activities = mergeMcpActivities([], [{ callId: use.callId, serviceId: use.serviceId, toolName: use.toolName, status: use.status,
      useEventId: use.eventId, afterEventId: 'evt_question' }]);
    expect(activities).toEqual([{ callId: 'call_1', serviceId: 'github', toolName: 'search_issues', status: 'running',
      errorCategory: null, afterEventId: 'evt_question', useEventId: 'evt_use', resultEventId: null }]);
    const outcome = (callId, eventId, status, errorCategory = null) => ({ callId, status, errorCategory, resultEventId: eventId });
    activities = mergeMcpActivities(activities, [outcome('call_1', 'evt_result', 'completed')]);
    expect(activities[0]).toMatchObject({ status: 'completed', resultEventId: 'evt_result', afterEventId: 'evt_question' });
    // Reconnect replays the tool-use frame after the result: the call stays completed.
    activities = mergeMcpActivities(activities, [use]);
    expect(activities).toHaveLength(1);
    expect(activities[0].status).toBe('completed');
    // A failure keeps only its category; the next turn's call is a separate record.
    activities = mergeMcpActivities(activities, [outcome('call_2', 'evt_result_2', 'failed', 'repo_forbidden')]);
    expect(activities.map(activity => [activity.callId, activity.status, activity.errorCategory])).toEqual([
      ['call_1', 'completed', null], ['call_2', 'failed', 'repo_forbidden'],
    ]);
  });

  it('历史页、实时帧与 reset 的归约', () => {
    const question = { id: 'evt_question', sessionId: 'sess', role: 'user', text: '汇总 PR', images: [], createdAt: null, speaker: null };
    let state = chatReducer(initialChatState, { type: 'history.loaded', first: true, payload: { items: [question], nextPage: null,
      session: { welcome: null, status: 'idle' }, cache: { source: 'cloud', syncedAt: null, stale: false },
      mcpActivities: [{ callId: 'call_old', serviceId: 'github', toolName: 'x', status: 'failed', errorCategory: 'auth_invalid',
        afterEventId: 'evt_question', useEventId: 'u', resultEventId: 'r' }] } });
    expect(state.mcpActivities).toHaveLength(1);
    state = chatReducer(state, { type: 'stream.event', payload: { event: use, frameId: 'evt_use' } });
    state = chatReducer(state, { type: 'stream.event', payload: { event: result, frameId: 'evt_result' } });
    // The same frames again (replay) advance nothing and add nothing.
    const replayed = chatReducer(state, { type: 'stream.event', payload: { event: use, frameId: 'evt_use' } });
    expect(replayed).toBe(state);
    expect(state.mcpActivities.map(activity => [activity.callId, activity.status, activity.afterEventId])).toEqual([
      ['call_old', 'failed', 'evt_question'], ['call_1', 'completed', 'evt_question'],
    ]);
    expect(state.cursor).toBe('evt_result');
    expect(chatReducer(state, { type: 'reset' }).mcpActivities).toEqual([]);
    // A page without MCP activities leaves the live ones untouched.
    expect(chatReducer(state, { type: 'timeline.loaded', payload: { items: [], nextPage: null }, first: true }).mcpActivities).toHaveLength(2);
  });
});

describe('目录外调用与无主结果（chat-state）', () => {
  it('只推进游标、不产生状态条；随后的正常配对照常显示', () => {
    // A call to a server outside the catalog carries no service id.
    let state = chatReducer(initialChatState, { type: 'stream.event', payload: { event: { ...use, callId: 'call_foreign', serviceId: null, serverName: null }, frameId: 'evt_foreign' } });
    // A result whose call is not on screen has nothing to complete.
    state = chatReducer(state, { type: 'stream.event', payload: { event: { ...result, callId: 'call_unknown' }, frameId: 'evt_unknown' } });
    expect(state.mcpActivities).toEqual([]);
    expect([state.cursor, state.seenIds]).toEqual(['evt_unknown', ['evt_foreign', 'evt_unknown']]);
    state = chatReducer(state, { type: 'stream.event', payload: { event: use, frameId: 'evt_use' } });
    state = chatReducer(state, { type: 'stream.event', payload: { event: result, frameId: 'evt_result' } });
    expect(state.mcpActivities.map(activity => [activity.callId, activity.status])).toEqual([['call_1', 'completed']]);
  });
});

describe('SSE 帧白名单（sse）', () => {
  const frame = (value, sessionId = 'sess') => checkedEvent(value, sessionId);
  it('只接受固定字段与固定状态的 MCP 帧', () => {
    expect(frame(use)).toEqual(use);
    expect(frame(result)).toEqual(result);
    expect(frame({ ...use, status: 'pending_confirmation', serviceId: null, serverName: null, toolName: null }).status).toBe('pending_confirmation');
    expect(frame({ ...result, status: 'failed', errorCategory: 'auth_invalid' }).errorCategory).toBe('auth_invalid');
    for (const invalid of [
      { ...use, status: 'completed' }, { ...use, callId: '' }, { ...use, eventId: 7 }, { ...use, serviceId: 5 },
      { ...result, status: 'running' }, { ...result, errorCategory: 'Bad credentials: ghp_secret' }, { ...result, callId: null },
      { ...use, sessionId: 'other' },
    ]) expect(() => frame(invalid)).toThrow();
    // An unknown frame type degrades to a cursor: its content never reaches the renderer.
    expect(frame({ type: 'mcp.tool_payload', sessionId: 'sess', content: 'PRIVATE' })).toEqual({ type: 'cursor', sessionId: 'sess' });
    // A well-formed frame never carries a payload to the renderer: the reducer keeps only its own keys.
    const state = chatReducer(initialChatState, { type: 'stream.event', payload: { event: { ...use, input: { q: 'PRIVATE CODE' } }, frameId: 'evt_use' } });
    expect(JSON.stringify(state.mcpActivities)).not.toContain('PRIVATE');
  });
});

describe('聊天中的 GitHub 调用状态', () => {
  async function chatWithGithub(user) {
    render(<App />);
    await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
    await user.click(screen.getByRole('button', { name: '连接', exact: true }));
    await screen.findAllByRole('button', { name: /打开 Bot/ });
    await user.click(screen.getByRole('button', { name: 'MCP 市场', exact: true }));
    const dialog = await screen.findByRole('dialog', { name: 'MCP 市场' });
    await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
    await user.type(await within(dialog).findByLabelText('GitHub Personal Access Token (PAT)'), 'ghp_test_only_chat_pat');
    await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
    await within(dialog).findByText(/@octocat/);
    await user.click(within(dialog).getByRole('switch', { name: `开启 ${STAR} 的 GitHub 服务` }));
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: `关闭 ${STAR} 的 GitHub 服务` })).toHaveAttribute('aria-checked', 'true'));
    await user.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
    await user.click(screen.getByRole('button', { name: `打开 Bot ${STAR}` }));
    const composer = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(composer).not.toBeDisabled());
    return composer;
  }

  it('调用中 → 已调用 GitHub，回答照常到达', async () => {
    const user = userEvent.setup();
    const composer = await chatWithGithub(user);
    await user.type(composer, '汇总这个仓库最近 7 天合并的 PR{Enter}');
    expect(await screen.findByText('正在调用 GitHub…')).toBeInTheDocument();
    expect(await screen.findByText('已调用 GitHub')).toBeInTheDocument();
    expect(await screen.findByText(/这是一条合成回复/)).toBeInTheDocument();
    expect(screen.queryByText('正在调用 GitHub…')).toBeNull();
    // 界面上没有工具入参、结果载荷或内部服务名。
    expect(document.body.textContent).not.toMatch(/qoderbot_github|search_issues/);
  });

  it('未启用 GitHub 的 Bot 问答不显示任何 MCP 状态', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
    await user.click(screen.getByRole('button', { name: '连接', exact: true }));
    await screen.findAllByRole('button', { name: /打开 Bot/ });
    await user.click(screen.getByRole('button', { name: `打开 Bot ${STAR}` }));
    const composer = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(composer).not.toBeDisabled());
    await user.type(composer, '汇总这个仓库最近 7 天合并的 GitHub PR{Enter}');
    await screen.findByText(/这是一条合成回复/);
    expect(document.querySelector('.qb-mcp-activity')).toBeNull();
  });

  it.each([
    ['mcp-repo-forbidden', '无权访问该仓库或仓库不存在，请确认授权范围', null],
    ['mcp-service-unavailable', 'GitHub 服务暂不可用，稍后可重试，当前仍可正常聊天', null],
  ])('场景 %s：失败按类别提示，失败后仍可正常聊天', async (scenario, message) => {
    const user = userEvent.setup();
    const composer = await chatWithGithub(user);
    setScenario(scenario);
    await user.type(composer, '看看 GitHub 上这个仓库的 PR{Enter}');
    expect(await screen.findByText(message)).toBeInTheDocument();
    // The failure is a status row only: the reply still arrives and the composer stays usable.
    await screen.findByText(/这是一条合成回复/);
    await waitFor(() => expect(composer).not.toBeDisabled());
    setScenario('normal');
    await user.type(composer, '你好{Enter}');
    await waitFor(() => expect(screen.getAllByText(/这是一条合成回复/).length).toBeGreaterThanOrEqual(2));
  });

  it('令牌失效提示并可直达 MCP 市场', async () => {
    const user = userEvent.setup();
    const composer = await chatWithGithub(user);
    // A rejected credential is rendered from its category alone (no raw error text) and links
    // straight to the market. The row is rendered in isolation to keep the chat mounted.
    const target = document.createElement('div');
    document.body.append(target);
    const { createRoot } = await import('react-dom/client');
    const { McpActivityRow } = await import('../components/MessageList.jsx');
    const opened = vi.fn();
    const root = createRoot(target);
    await act(async () => root.render(<McpActivityRow activities={[{ callId: 'call_auth', status: 'failed', errorCategory: 'auth_invalid', afterEventId: null }]} onOpenMcp={opened} />));
    expect(within(target).getByText('GitHub 令牌无效或已过期')).toBeInTheDocument();
    await user.click(within(target).getByRole('button', { name: '前往 MCP 市场' }));
    expect(opened).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    target.remove();
    expect(composer).toBeInTheDocument();
  });
});
