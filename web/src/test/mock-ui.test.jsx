import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { MockPanel } from '../components/MockPanel.jsx';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { resetMockState(); server.resetHandlers(); vi.unstubAllEnvs(); });
afterAll(() => server.close());

const refreshConfig = async () => {
  let received = false;
  const observe = ({ request }) => { if (request.method === 'GET' && new URL(request.url).pathname === '/api/config') received = true; };
  server.events.on('response:mocked', observe);
  try {
    act(() => window.dispatchEvent(new Event('qoderbot:mock-reset')));
    await waitFor(() => expect(received).toBe(true));
    await act(async () => {});
  } finally { server.events.removeListener('response:mocked', observe); }
};

async function mockCreate(name = '欢迎测试') {
  await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await userEvent.click(screen.getByRole('button', { name: '连接' }));
  await userEvent.click(await screen.findByRole('button', { name: '新建 Bot' }));
  await userEvent.type(screen.getByLabelText('Bot名字'), name);
  await userEvent.click(screen.getByRole('button', { name: '创建', exact: true }));
}

describe('真实组件与MSW模拟服务', () => {
  it('电影大师欢迎包含名称相关的电影提问示例，不显示内部前缀或引导', async () => {
    render(<App />); await mockCreate('电影大师');
    await screen.findByText(/你好，我是电影大师/);
    expect(await screen.findByText(/我想找一部爱情电影/)).toBeInTheDocument();
    expect(screen.getByText(/适合周末看的悬疑片/)).toBeInTheDocument();
    expect(screen.getByText(/介绍《星际穿越》的剧情和看点/)).toBeInTheDocument();
    expect(screen.queryByText(/qoderbot_/)).toBeNull();
    expect(screen.queryByText('请主动介绍自己并给出欢迎引导')).toBeNull();
  });
  it('创建返回会话，欢迎assistant经历史和SSE展示，自动引导按ID过滤而同文用户消息保留', async () => {
    const posts = [];
    const observe = ({ request }) => { if (request.method === 'POST') posts.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      render(<App />); await mockCreate();
      expect(screen.queryByRole('button', { name: '开始对话' })).toBeNull();
      await screen.findByText(/你好，我是欢迎测试/);
      expect(screen.getByText(/把这段文字整理成三条要点/)).toBeInTheDocument();
      expect(screen.getByText(/为周末出行安排一个两天计划/)).toBeInTheDocument();
      expect(screen.getByText(/把这个概念讲给初学者/)).toBeInTheDocument();
      expect(screen.queryByText('请主动介绍自己并给出欢迎引导')).toBeNull();
      const input = screen.getByRole('textbox', { name: '消息' });
      await waitFor(() => expect(input).not.toBeDisabled());
      await userEvent.type(input, '请主动介绍自己并给出欢迎引导');
      // The welcome turn may still be running when the textarea enables; wait for the send
      // affordance so Enter is not swallowed by the busy guard (pre-existing timing race).
      await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled());
      await userEvent.type(input, '{Enter}');
      expect(await screen.findByText('请主动介绍自己并给出欢迎引导')).toBeInTheDocument();
      await screen.findByText('这是一条合成回复。不会调用任何云服务。');
      await userEvent.click(screen.getByRole('button', { name: '打开 Bot 星星助手 A' }));
      await userEvent.click(screen.getByRole('button', { name: '打开 Bot 欢迎测试' }));
      await screen.findByText('请主动介绍自己并给出欢迎引导');
      expect(posts.filter(path => path.endsWith('/session'))).toHaveLength(0);
      expect(posts.filter(path => path === '/api/bots')).toHaveLength(1);
    } finally { server.events.removeListener('request:start', observe); }
  });
  it('整页重挂载后无Session的新Bot仍使用初始化恢复而非开始按钮', async () => {
    resetMockState('welcome-no-session');
    const page = render(<App />); await mockCreate();
    await screen.findByRole('button', { name: '重试欢迎初始化' });
    page.unmount();
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: '加载更多 Bot' }));
    await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 欢迎测试' }));
    expect(await screen.findByRole('button', { name: '重试欢迎初始化' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始对话' })).toBeNull();
  });
  it.each(['welcome-pending', 'welcome-no-session', 'welcome-unknown', 'welcome-rejected'])('模拟%s恢复当前Bot，不重复创建', async scenario => {
    resetMockState(scenario);
    const posts = [];
    const observe = ({ request }) => { if (request.method === 'POST') posts.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      render(<App />); await mockCreate();
      const readonly = scenario === 'welcome-unknown';
      const button = await screen.findByRole('button', { name: readonly ? '核对欢迎状态' : '重试欢迎初始化' });
      expect(screen.queryByRole('button', { name: '开始对话' })).toBeNull();
      const input = screen.queryByRole('textbox', { name: '消息' });
      if (input) expect(input).toBeDisabled();
      setScenario('normal');
      await userEvent.click(button);
      await screen.findByText(/你好，我是欢迎测试/);
      expect(screen.getByText(/把这段文字整理成三条要点/)).toBeInTheDocument();
      expect(screen.getByText(/为周末出行安排一个两天计划/)).toBeInTheDocument();
      expect(screen.getByText(/把这个概念讲给初学者/)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
      expect(posts.filter(path => path === '/api/bots')).toHaveLength(1);
      expect(posts.filter(path => path.endsWith('/session'))).toHaveLength(readonly ? 0 : 1);
    } finally { server.events.removeListener('request:start', observe); }
  });
  it('同修订配置初始化重读保留选中会话、草稿与列表，不关闭现有消息流', async () => {
    const streams = [];
    const observe = ({ request }) => { if (new URL(request.url).pathname.endsWith('/stream')) streams.push(request); };
    server.events.on('request:start', observe);
    try {
      render(<App />);
      await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
      await userEvent.click(screen.getByRole('button', { name: '连接' }));
      const bots = await screen.findAllByRole('button', { name: /打开 Bot/ });
      await userEvent.click(bots[0]);
      const input = await screen.findByRole('textbox', { name: '消息' });
      await waitFor(() => expect(input).not.toBeDisabled());
      await userEvent.type(input, '保留草稿');
      await refreshConfig();
      expect(screen.getByRole('textbox', { name: '消息' })).toBe(input);
      expect(input).toHaveValue('保留草稿');
      expect(screen.getAllByRole('button', { name: /打开 Bot/ })).toHaveLength(2);
      expect(screen.queryByText('正在加载 Bot…')).toBeNull();
      expect(streams).toHaveLength(1);
      expect(streams[0].signal.aborted).toBe(false);
    } finally { server.events.removeListener('request:start', observe); }
  });
  it('同修订配置重读不取消正在返回的列表，列表加载可正常收尾', async () => {
    let release;
    let listRequests = 0;
    const gate = new Promise(resolve => { release = resolve; });
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await previousFetch(url, options);
      if (new URL(url).pathname === '/api/bots' && options.method === 'GET') {
        listRequests++;
        if (listRequests === 1) await gate;
      }
      return response;
    });
    try {
      render(<App />);
      await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
      await userEvent.click(screen.getByRole('button', { name: '连接' }));
      await waitFor(() => expect(listRequests).toBe(1));
      expect(screen.getByText('正在加载 Bot…')).toBeInTheDocument();
      await refreshConfig();
      await act(async () => release());
      expect(await screen.findAllByRole('button', { name: /打开 Bot/ })).toHaveLength(2);
      expect(screen.queryByText('正在加载 Bot…')).toBeNull();
      expect(listRequests).toBe(1);
    } finally { release(); vi.unstubAllGlobals(); }
  });
  it('完整配置、历史与两轮回复', async () => {
    render(<App />);
    await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    const first = await screen.findAllByRole('button', { name: /打开 Bot/ });
    await userEvent.click(first[0]);
    const start = screen.queryByRole('button', { name: '开始对话' });
    if (start) await userEvent.click(start);
    const input = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(input).not.toBeDisabled());
    await userEvent.type(input, '第一轮{Enter}');
    await screen.findByText('这是一条合成回复。不会调用任何云服务。');
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeDisabled());
    await userEvent.type(input, '第二轮{Enter}');
    await waitFor(() => expect(screen.getAllByText('这是一条合成回复。不会调用任何云服务。')).toHaveLength(2));
  });
  it('合并时间线加载更早走Bot级入口，归档Session的缓存快照按时间并入', async () => {
    const requests = [];
    const observe = ({ request }) => { requests.push(`${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`); };
    server.events.on('request:start', observe);
    try {
      render(<App />);
      await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
      await userEvent.click(screen.getByRole('button', { name: '连接' }));
      await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 星星助手 A' }));
      await screen.findByText('从一个小目标开始。');
      expect(requests.some(entry => entry.startsWith('GET /api/bots/') && entry.includes('/messages'))).toBe(true);
      await userEvent.click(screen.getByRole('button', { name: '加载更早消息' }));
      await screen.findByText('你好，我是合成的星星助手。');
      await userEvent.click(screen.getByRole('button', { name: '加载更早消息' }));
      await screen.findByText('更早的提问');
      expect(screen.getByText('更早的回答')).toBeInTheDocument();
      const olderCalls = requests.filter(entry => entry.startsWith('GET /api/bots/') && entry.includes('/messages?page='));
      expect(olderCalls.length).toBe(2);
      expect(requests.filter(entry => entry.startsWith('GET /api/sessions/') && entry.includes('/messages?page='))).toHaveLength(0);
      expect(screen.queryByRole('button', { name: '加载更早消息' })).toBeNull();
    } finally { server.events.removeListener('request:start', observe); }
  });
  it('旧缓存恢复新鲜历史与ready后清除离线告警，不自动发送或取消', async () => {
    resetMockState('cache-stale');
    const posts = [];
    const observe = ({ request }) => { if (request.method === 'POST') posts.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      render(<App />);
      await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
      await userEvent.click(screen.getByRole('button', { name: '连接' }));
      const bots = await screen.findAllByRole('button', { name: /打开 Bot/ });
      await userEvent.click(bots[0]);
      await screen.findByText('当前显示离线缓存，请恢复网络后同步');
      const input = screen.getByRole('textbox', { name: '消息' });
      expect(input).toBeDisabled();
      setScenario('normal');
      await userEvent.click(screen.getByRole('button', { name: '同步历史与状态' }));
      await waitFor(() => expect(input).not.toBeDisabled(), { timeout: 2500 });
      expect(screen.queryByText('当前显示离线缓存，请恢复网络后同步')).toBeNull();
      expect(posts.filter(path => /\/(messages|cancel|session)$/.test(path))).toEqual([]);
    } finally { server.events.removeListener('request:start', observe); }
  });
  it('重置指定模拟场景后回到门禁，不丢失场景选择', async () => {
    render(<><App /><MockPanel /></>);
    await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    await screen.findAllByRole('button', { name: /打开 Bot/ });
    await userEvent.click(screen.getByText('模拟场景'));
    await userEvent.selectOptions(screen.getByLabelText('模拟场景'), 'empty');
    await userEvent.click(screen.getByRole('button', { name: '重置模拟连接' }));
    await screen.findByLabelText('Qoder PAT');
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'demo-pat-a');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    expect(await screen.findByText('还没有 Bot')).toBeInTheDocument();
  });
  it('bots 列表响应携带 v13 previews 映射，值取夹具最新文本消息首句', async () => {
    let previews;
    const observe = async ({ request, response }) => {
      if (request.method === 'GET' && new URL(request.url).pathname === '/api/bots') {
        previews = (await response.clone().json()).previews;
      }
    };
    server.events.on('response:mocked', observe);
    try {
      render(<App />);
      await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
      await userEvent.click(screen.getByRole('button', { name: '连接' }));
      await screen.findAllByRole('button', { name: /打开 Bot/ });
      await waitFor(() => expect(previews).toEqual({
        agent_mock_a_star: '从一个小目标开始',
        agent_mock_a_bunny: '把复杂问题拆成三个简单步骤',
      }));
    } finally { server.events.removeListener('response:mocked', observe); }
  });
});
