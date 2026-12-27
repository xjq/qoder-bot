import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import App from '../App.jsx';
import { server } from './mock-server.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { formatContextWindow, formatNextRun, formatRoutineSchedule } from '../routine-schedule.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState('normal'); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { server.resetHandlers(); resetMockState('normal'); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

async function connect(user, pat = 'demo-pat-a') {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), pat);
  await user.click(screen.getByRole('button', { name: '连接', exact: true }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}

describe('定时任务与上下文显示辅助函数', () => {
  it('格式化常见 5 位 Cron 与上下文窗口，缺失下次执行时间不本地编造', () => {
    expect(formatContextWindow(1000000)).toBe('1M');
    expect(formatContextWindow(204000)).toBe('204K');
    expect(formatContextWindow(null)).toBeNull();
    expect(formatRoutineSchedule('0 9 * * *', 'Asia/Shanghai')).toBe('每天 09:00 · Asia/Shanghai');
    expect(formatRoutineSchedule('0 18 * * 5', 'Asia/Shanghai')).toBe('每周五 18:00 · Asia/Shanghai');
    expect(formatRoutineSchedule('15 8 * * 1-5', 'UTC')).toBe('工作日 08:15 · UTC');
    expect(formatNextRun({ enabled: false, upcomingRunsAt: [] })).toBe('已暂停');
    expect(formatNextRun({ enabled: true, upcomingRunsAt: [] })).toBe('下次执行时间未知');
    expect(formatNextRun({ enabled: true, timezone: 'Asia/Shanghai', upcomingRunsAt: ['2026-01-02T01:00:00.000Z'] })).toContain('下次：');
  });
});

describe('主窗体顶部 Bot 胶囊与右侧属性面板', () => {
  it('空态不显示顶部 Bot 胶囊；选中单聊 Bot 后显示胶囊，点击展开属性看到模型与定时任务，关闭保留输入草稿', async () => {
    const user = userEvent.setup();
    await connect(user);

    // 工作区空态无顶部胶囊
    expect(screen.queryByRole('button', { name: /属性$/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: '打开 Bot 星星助手 A' }));
    const composer = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(composer).not.toBeDisabled());
    await user.type(composer, '保留这段草稿');

    const pill = screen.getByRole('button', { name: '星星助手 A 属性' });
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    await user.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'true');

    const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
    expect(within(panel).getByText('星星助手 A')).toBeInTheDocument();
    expect(within(panel).getByText('云端已连接')).toBeInTheDocument();

    // 看到当前模型与定时任务列表，且无定时任务详情编辑入口或新建表单
    expect(await within(panel).findByText('GLM-5.4')).toBeInTheDocument();
    expect(await within(panel).findByText('每日早报 A')).toBeInTheDocument();
    expect(within(panel).getByText('周五回顾 A')).toBeInTheDocument();
    expect(within(panel).getByText(/在对话中用自然语言创建或修改定时任务/)).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /新建定时任务/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: /编辑/ })).toBeNull();

    // 关闭属性面板不丢草稿
    await user.click(within(panel).getByRole('button', { name: '关闭属性面板' }));
    expect(screen.queryByRole('complementary', { name: 'Bot 属性' })).toBeNull();
    expect(composer).toHaveValue('保留这段草稿');
  });

  it('单聊 Bot 可通过单下拉切换模型（自动最大上下文并同步当前会话），异常时支持只读核对', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '打开 Bot 星星助手 A' }));
    await user.click(screen.getByRole('button', { name: '星星助手 A 属性' }));

    const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
    await within(panel).findByText('GLM-5.4');

    await user.click(within(panel).getByRole('button', { name: '选择模型' }));
    const listbox = within(panel).getByRole('listbox', { name: '可选模型' });
    expect(within(listbox).getByText('自动最大上下文 204K')).toBeInTheDocument();
    await user.click(within(listbox).getByRole('option', { name: /DeepSeek-V4-Pro/ }));

    expect(await within(panel).findByText('模型已切换并同步至当前会话')).toBeInTheDocument();
    expect(within(panel).getByText('DeepSeek-V4-Pro')).toBeInTheDocument();
    expect(within(panel).getByText(/当前 204K/)).toBeInTheDocument();

    // 当前会话同步失败时如实提示但不丢弃已保存的 Bot 模型
    setScenario('model-session-sync-failed');
    await user.click(within(panel).getByRole('button', { name: '选择模型' }));
    await user.click(within(panel).getByRole('option', { name: /旗舰（Ultra）/ }));
    expect(await within(panel).findByText(/当前会话同步失败/)).toBeInTheDocument();
    expect(within(panel).getByText('旗舰（Ultra）')).toBeInTheDocument();

    // 更新结果未知时走只读核对，不自动重放
    setScenario('model-update-unknown');
    await user.click(within(panel).getByRole('button', { name: '选择模型' }));
    await user.click(within(panel).getByRole('option', { name: /Qwen4-Max/ }));
    expect(await within(panel).findByText(/模型更新结果待确认/)).toBeInTheDocument();
    const checkBtn = within(panel).getByRole('button', { name: '核对模型状态' });
    setScenario('normal');
    await user.click(checkBtn);
    expect(await within(panel).findByText('已核对云端模型更新成功')).toBeInTheDocument();
    expect(within(panel).getByText('Qwen4-Max')).toBeInTheDocument();
  });

  it('单聊 Bot 可启停定时任务，结果未知走只读核对；无任务时展示空态', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '打开 Bot 星星助手 A' }));
    await user.click(screen.getByRole('button', { name: '星星助手 A 属性' }));

    const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
    const dailySwitch = await within(panel).findByRole('switch', { name: '暂停定时任务 每日早报 A' });
    expect(dailySwitch).toHaveAttribute('aria-checked', 'true');

    // 暂停
    await user.click(dailySwitch);
    expect(await within(panel).findByText('已暂停定时任务，后续计划不再触发')).toBeInTheDocument();
    const resumeSwitch = within(panel).getByRole('switch', { name: '开启定时任务 每日早报 A' });
    expect(resumeSwitch).toHaveAttribute('aria-checked', 'false');

    // 开启（明确提示不补跑）
    await user.click(resumeSwitch);
    expect(await within(panel).findByText('已开启定时任务，仅恢复后续计划，不补跑停用期间任务')).toBeInTheDocument();

    // 启停结果未知 -> 只读核对
    setScenario('routine-toggle-unknown');
    await user.click(within(panel).getByRole('switch', { name: '暂停定时任务 每日早报 A' }));
    expect(await within(panel).findByText('启停结果待确认，请先核对云端状态')).toBeInTheDocument();
    setScenario('normal');
    await user.click(within(panel).getByRole('button', { name: '核对状态' }));
    expect(await within(panel).findByText('已确认暂停')).toBeInTheDocument();

    // 切到无定时任务的 Bot，自动刷新为空态
    await user.click(screen.getByRole('button', { name: '打开 Bot 灵感兔 A' }));
    expect(await within(panel).findByText('暂无定时任务')).toBeInTheDocument();
    expect(await within(panel).findByText('Qwen4-Max')).toBeInTheDocument();
  });

  it('群聊 Bot 顶部胶囊带群聊标识，属性面板隐藏模型与定时任务，仅展示群成员与管理入口', async () => {
    resetMockState('group-chat');
    const user = userEvent.setup();
    await connect(user);

    await user.click(screen.getByRole('button', { name: '打开 Bot 研发群 A' }));
    const pill = screen.getByRole('button', { name: '研发群 A 属性' });
    expect(within(pill).getByText('群聊')).toBeInTheDocument();

    // 群聊不请求模型接口或定时任务接口
    let modelRequested = false;
    let routineRequested = false;
    server.use(
      http.get(/\/api\/models$/, () => { modelRequested = true; return HttpResponse.json({ items: [], defaultModelId: null }); }),
      http.get(/\/api\/bots\/[^/]+\/model$/, () => { modelRequested = true; return HttpResponse.json({ model: null }); }),
      http.get(/\/api\/bots\/[^/]+\/routines$/, () => { routineRequested = true; return HttpResponse.json({ items: [], nextPage: null }); }),
    );

    await user.click(pill);
    const panel = await screen.findByRole('complementary', { name: '群聊属性' });
    expect(within(panel).queryByRole('button', { name: '选择模型' })).toBeNull();
    expect(within(panel).queryByText('定时任务')).toBeNull();

    // 展示群成员与已归档标记
    expect(await within(panel).findByText('星星助手 A')).toBeInTheDocument();
    expect(within(panel).getByText('灵感兔 A')).toBeInTheDocument();
    expect(within(panel).getByText('退休猫 A')).toBeInTheDocument();
    expect(within(panel).getByText('已归档')).toBeInTheDocument();
    expect(modelRequested).toBe(false);
    expect(routineRequested).toBe(false);

    // 点击「管理成员」直接打开既有群成员管理弹窗
    await user.click(within(panel).getByRole('button', { name: '管理成员' }));
    expect(await screen.findByRole('dialog', { name: '群成员' })).toBeInTheDocument();
  });
});
