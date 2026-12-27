import { aggregateAttachmentError, attachmentDraftError } from '../chat/attachments';
import type { DraftAttachment } from '../business/types';

const item = (kind: DraftAttachment['kind'], size: number, error: DraftAttachment['error'] = null, id = `${kind}-${size}`): DraftAttachment =>
  ({ id, kind, name: `${id}.${kind === 'image' ? 'png' : 'md'}`, size, mimeType: kind === 'image' ? 'image/png' : 'text/markdown', uri: null, ownedTemp: false, bytes: null, error });
const MiB = 1024 * 1024;

describe('draft attachment aggregate limits (single source: server/attachments.mjs)', () => {
  test('counts and total size come from the shared constants', () => {
    expect(aggregateAttachmentError([])).toBeNull();
    expect(aggregateAttachmentError([item('image', 1), item('image', 1), item('image', 1), item('image', 1)])).toBeNull();
    expect(aggregateAttachmentError(Array.from({ length: 5 }, (_, index) => item('image', 1, null, `i${index}`)))).toBe('图片最多 4 张');
    expect(aggregateAttachmentError(Array.from({ length: 5 }, (_, index) => item('file', 1, null, `f${index}`)))).toBeNull();
    expect(aggregateAttachmentError(Array.from({ length: 6 }, (_, index) => item('file', 1, null, `f${index}`)))).toBe('文件最多 5 个');
    // 4 images at 7.5 MiB plus one file of 70 MiB stays under the total; one more byte does not.
    const images = Array.from({ length: 4 }, (_, index) => item('image', 7.5 * MiB, null, `i${index}`));
    expect(aggregateAttachmentError([...images, item('file', 70 * MiB)])).toBeNull();
    expect(aggregateAttachmentError([...images, item('file', 70 * MiB + 1)])).toBe('附件总大小不能超过 100 MB');
  });

  test('the first violated rule wins and rejected items do not hide count errors', () => {
    const five = Array.from({ length: 5 }, (_, index) => item('image', 1, null, `i${index}`));
    expect(aggregateAttachmentError([...five, item('file', 1, 'FILE_TOO_LARGE')])).toBe('图片最多 4 张');
  });

  test('the composer notice names the rejected item and its reason', () => {
    expect(attachmentDraftError([], null)).toBeNull();
    // A read failure of another document is shown next to the valid draft and never blocks it.
    expect(attachmentDraftError([item('file', 1)], '无法读取所选附件')).toBe('无法读取所选附件');
    expect(attachmentDraftError([item('file', 1, 'FILE_TOO_LARGE')], null)).toBe('file-1.md：附件超过大小限制');
    expect(attachmentDraftError([item('image', 1, 'FILE_TYPE_UNSUPPORTED')], null)).toBe('image-1.png：不支持的附件类型');
    expect(attachmentDraftError([item('file', 1, 'ATTACHMENT_READ_FAILED')], null)).toBe('file-1.md：无法读取所选附件');
    expect(attachmentDraftError([], '无法读取所选附件')).toBe('无法读取所选附件');
  });
});
