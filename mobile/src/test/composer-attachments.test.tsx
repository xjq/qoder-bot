// Issue #116: the composer's attachment entry, chips, notices and the send lock for
// attachment-only messages. Without the picker callbacks the composer is unchanged.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { DraftAttachment } from '../business/types';
import { Composer } from '../components/Composer';
import { ThemeContext, themeOf } from '../ui/tokens';

const image = (id: string): DraftAttachment => ({ id, kind: 'image', name: `截图-${id}.png`, size: 1536, mimeType: 'image/png', uri: `file:///cache/${id}.tmp`, ownedTemp: true, bytes: null, error: null });
const file = (id: string, error: DraftAttachment['error'] = null): DraftAttachment => ({ id, kind: 'file', name: `${id}.md`, size: 2048, mimeType: 'text/markdown', uri: error ? null : `file:///cache/${id}.tmp`, ownedTemp: error === null, bytes: null, error });

function renderComposer(props: Partial<React.ComponentProps<typeof Composer>> = {}) {
  const onSend = jest.fn().mockResolvedValue(undefined);
  const onDraft = jest.fn();
  const onPickImage = jest.fn().mockResolvedValue(undefined);
  const onPickFile = jest.fn().mockResolvedValue(undefined);
  const onRemoveAttachment = jest.fn().mockResolvedValue(undefined);
  const utils = render(
    <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 0, left: 0 }}>
      <ThemeContext.Provider value={themeOf(false)}>
        <Composer draft="" onDraft={onDraft} onSend={onSend} onCancel={jest.fn()} ready busy={false} canceling={false}
          onPickImage={onPickImage} onPickFile={onPickFile} onRemoveAttachment={onRemoveAttachment} {...props} />
      </ThemeContext.Provider>
    </SafeAreaInsetsContext.Provider>,
  );
  const rerender = (next: Partial<React.ComponentProps<typeof Composer>>) => utils.rerender(
    <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 0, left: 0 }}>
      <ThemeContext.Provider value={themeOf(false)}>
        <Composer draft="" onDraft={onDraft} onSend={onSend} onCancel={jest.fn()} ready busy={false} canceling={false}
          onPickImage={onPickImage} onPickFile={onPickFile} onRemoveAttachment={onRemoveAttachment} {...props} {...next} />
      </ThemeContext.Provider>
    </SafeAreaInsetsContext.Provider>,
  );
  return { ...utils, onSend, onDraft, onPickImage, onPickFile, onRemoveAttachment, rerender };
}

describe('Composer attachments', () => {
  test('without the picker callbacks there is no attachment entry and no chip row', () => {
    render(
      <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 0, left: 0 }}>
        <ThemeContext.Provider value={themeOf(false)}>
          <Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onCancel={jest.fn()} ready busy={false} canceling={false} />
        </ThemeContext.Provider>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(screen.queryByTestId('composer-attach')).toBeNull();
    expect(screen.queryByTestId('attachment-chips')).toBeNull();
    expect(screen.queryByLabelText('发送')).not.toBeNull();
  });

  test('the attachment entry opens a menu with image and file options and closes before the callback', () => {
    const { onPickImage, onPickFile } = renderComposer();
    fireEvent(screen.getByLabelText('添加附件'), 'press');
    expect(screen.getByTestId('attachment-menu')).toBeTruthy();
    expect(screen.getByLabelText('选择图片')).toBeTruthy();
    expect(screen.getByLabelText('选择文件')).toBeTruthy();
    fireEvent(screen.getByLabelText('选择图片'), 'press');
    expect(onPickImage).toHaveBeenCalledTimes(1);
    expect(onPickFile).not.toHaveBeenCalled();
    expect(screen.queryByTestId('attachment-menu')).toBeNull();
    fireEvent(screen.getByLabelText('添加附件'), 'press');
    fireEvent(screen.getByLabelText('选择文件'), 'press');
    expect(onPickFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('attachment-menu')).toBeNull();
  });

  test('the attachment menu and the group member list are never open together', () => {
    const { rerender } = renderComposer({ mentionCandidates: [{ botId: 'agent_a', name: '小星', avatar: null, archived: false }], onMentionOpen: jest.fn() });
    rerender({ draft: '' });
    fireEvent(screen.getByLabelText('添加附件'), 'press');
    fireEvent(screen.getByLabelText('选择群成员'), 'press');
    expect(screen.queryByTestId('attachment-menu')).toBeNull();
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    fireEvent(screen.getByLabelText('添加附件'), 'press');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
    expect(screen.getByTestId('attachment-menu')).toBeTruthy();
  });

  test('selected items render as removable chips; image chips show their local thumbnail', () => {
    const { onRemoveAttachment } = renderComposer({ attachments: [image('a'), file('b')] });
    expect(screen.getByTestId('attachment-chips')).toBeTruthy();
    expect(screen.getByTestId('attachment-a')).toBeTruthy();
    expect(screen.getByTestId('attachment-thumb-a')).toBeTruthy();
    expect(screen.getByText('截图-a.png')).toBeTruthy();
    expect(screen.getByText('PNG · 2 KB')).toBeTruthy();
    expect(screen.getByTestId('attachment-b')).toBeTruthy();
    expect(screen.queryByTestId('attachment-thumb-b')).toBeNull();
    expect(screen.getByText('b.md')).toBeTruthy();
    expect(screen.getByText('文件 · 2 KB')).toBeTruthy();
    fireEvent(screen.getByLabelText('移除附件 b.md'), 'press');
    expect(onRemoveAttachment).toHaveBeenCalledWith('b');
    expect(onRemoveAttachment).toHaveBeenCalledTimes(1);
  });

  test('a rejected item shows a notice and keeps sending disabled until it is removed', () => {
    const { onSend, rerender } = renderComposer({ attachments: [file('bad', 'FILE_TOO_LARGE')] });
    expect(screen.getByTestId('attachment-error')).toHaveTextContent('bad.md：附件超过大小限制');
    expect(screen.getByLabelText('发送')).toBeDisabled();
    fireEvent(screen.getByLabelText('发送'), 'press');
    expect(onSend).not.toHaveBeenCalled();
    rerender({ attachments: [] });
    expect(screen.queryByTestId('attachment-error')).toBeNull();
    expect(screen.getByLabelText('发送')).toBeDisabled();
  });

  test('the aggregate limits are shown once and keep sending disabled', () => {
    const { onSend } = renderComposer({ attachments: Array.from({ length: 5 }, (_, index) => image(`i${index}`)) });
    expect(screen.getByTestId('attachment-error')).toHaveTextContent('图片最多 4 张');
    expect(screen.getByLabelText('发送')).toBeDisabled();
    fireEvent(screen.getByLabelText('发送'), 'press');
    expect(onSend).not.toHaveBeenCalled();
  });

  test('a failed read of another document is a notice only: valid attachments and text still send', () => {
    const { onSend } = renderComposer({ draft: '看看', attachments: [image('a')], attachError: '无法读取所选附件' });
    expect(screen.getByTestId('attachment-error')).toHaveTextContent('无法读取所选附件');
    fireEvent(screen.getByLabelText('发送'), 'press');
    expect(onSend).toHaveBeenCalledWith('看看');
  });

  test('attachments may be sent with no text, and the lock releases once they are acknowledged', async () => {
    const { onSend, rerender } = renderComposer({ attachments: [image('a')] });
    expect(screen.getByLabelText('发送')).not.toBeDisabled();
    fireEvent(screen.getByLabelText('发送'), 'press');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith('');
    // While the callback is in flight the lock holds even though nothing visibly changed.
    expect(screen.getByLabelText('发送')).toBeDisabled();
    await act(async () => { await Promise.resolve(); });
    // The owner accepted: the attachments leave the draft, which releases the lock.
    rerender({ attachments: [], busy: false });
    expect(screen.getByLabelText('发送')).toBeDisabled();
    rerender({ attachments: [image('b')] });
    expect(screen.getByLabelText('发送')).not.toBeDisabled();
  });

  test('the attachment entry is disabled while sending, cancelling, picking or not ready', () => {
    const { rerender } = renderComposer();
    expect(screen.getByLabelText('添加附件')).not.toBeDisabled();
    for (const next of [{ busy: true }, { canceling: true }, { picking: true }, { ready: false }]) {
      rerender(next);
      expect(screen.getByLabelText('添加附件')).toBeDisabled();
      expect(screen.queryByTestId('attachment-menu')).toBeNull();
    }
  });

  test('an attachment-only send that is rejected reports the unknown result only when unacknowledged', async () => {
    const { onSend } = renderComposer({ attachments: [image('a')] });
    onSend.mockRejectedValueOnce(new Error('rejected'));
    fireEvent(screen.getByLabelText('发送'), 'press');
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('发送结果未知，请核对记录后重试')).toBeTruthy();
    expect(screen.getByLabelText('添加附件')).toBeDisabled();
  });
});
