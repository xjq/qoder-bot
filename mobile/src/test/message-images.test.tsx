// Issue #116: image metadata cards inside user bubbles. Only metadata is shown; the inline
// image data is stripped by the core and never rendered, and messages without images are unchanged.
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type { Message } from '../types';
import { MessageList } from '../components/MessageList';
import { ThemeContext, themeOf } from '../ui/tokens';

const message = (id: string, role: Message['role'], text: string, images?: Message['images']): Message =>
  ({ id, sessionId: 'sess_1', role, text, images, createdAt: null, speaker: null });

function renderList(messages: Message[]) {
  return render(
    <ThemeContext.Provider value={themeOf(false)}>
      <MessageList messages={messages} nextPage={null} onLoadOlder={jest.fn()} />
    </ThemeContext.Provider>,
  );
}

describe('MessageList image metadata cards', () => {
  test('a user message with images and no text renders cards instead of an empty bubble', () => {
    renderList([message('u1', 'user', '', [{ mediaType: 'image/png', sizeBytes: 2048, data: null }])]);
    expect(screen.getByTestId('msg-images-u1')).toBeTruthy();
    expect(screen.getByTestId('msg-image-u1-0')).toBeTruthy();
    expect(screen.getByText('图片 · PNG · 2 KB')).toBeTruthy();
    expect(screen.queryByTestId('msg-image-u1-1')).toBeNull();
  });

  test('cards sit above the text when both are present, one card per image, metadata falling back gracefully', () => {
    renderList([message('u2', 'user', '看看这两张', [
      { mediaType: 'image/jpeg', sizeBytes: 3 * 1024 * 1024, data: null },
      { mediaType: null, sizeBytes: null, data: null },
    ])]);
    expect(screen.getByTestId('msg-image-u2-0')).toBeTruthy();
    expect(screen.getByTestId('msg-image-u2-1')).toBeTruthy();
    expect(screen.getByText('图片 · JPEG · 3.0 MB')).toBeTruthy();
    expect(screen.getByText('图片')).toBeTruthy();
    expect(screen.getByText('看看这两张')).toBeTruthy();
  });

  test('messages without images and assistant messages keep their original rendering', () => {
    renderList([
      message('u3', 'user', '纯文字', []),
      message('a1', 'assistant', '回复', [{ mediaType: 'image/png', sizeBytes: 1, data: null }]),
      { ...message('u4', 'user', '旧数据'), images: undefined },
    ]);
    expect(screen.queryByTestId('msg-images-u3')).toBeNull();
    expect(screen.queryByTestId('msg-images-a1')).toBeNull();
    expect(screen.queryByTestId('msg-images-u4')).toBeNull();
    expect(screen.getByText('纯文字')).toBeTruthy();
    expect(screen.getByText('回复')).toBeTruthy();
    expect(screen.getByText('旧数据')).toBeTruthy();
    expect(screen.queryByText(/^图片/)).toBeNull();
  });

  test('image bytes and remote sources are never rendered', () => {
    renderList([message('u5', 'user', '', [{ mediaType: 'image/png', sizeBytes: 4, data: 'iVBORw0KGgo=' }])]);
    expect(screen.queryByText('iVBORw0KGgo=')).toBeNull();
  });
});
