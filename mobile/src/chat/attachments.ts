// Draft attachment limits shared with the server core (counts and total size); per-item kind,
// size and type checks happen when the document is picked.
import { IMAGE_MAX_COUNT, FILE_MAX_COUNT, TOTAL_MAX } from '../../../server/attachments.mjs';
import type { DraftAttachment } from '../business/types';

/** The first aggregate rule the draft violates, or null when it may be sent. */
export function aggregateAttachmentError(items: readonly DraftAttachment[]): string | null {
  if (items.length === 0) return null;
  const images = items.filter(item => item.kind === 'image').length;
  const files = items.length - images;
  if (images > IMAGE_MAX_COUNT) return `图片最多 ${IMAGE_MAX_COUNT} 张`;
  if (files > FILE_MAX_COUNT) return `文件最多 ${FILE_MAX_COUNT} 个`;
  const total = items.reduce((sum, item) => sum + item.size, 0);
  if (total > TOTAL_MAX) return `附件总大小不能超过 ${TOTAL_MAX / 1024 / 1024} MB`;
  return null;
}

/** Sanitized reasons for one rejected document; file contents and paths never appear. */
export const ATTACHMENT_ERROR_TEXT: Record<NonNullable<DraftAttachment['error']>, string> = {
  FILE_TOO_LARGE: '附件超过大小限制',
  FILE_TYPE_UNSUPPORTED: '不支持的附件类型',
  ATTACHMENT_READ_FAILED: '无法读取所选附件',
};

/** The message to show above the composer for a draft that cannot be sent, if any. */
export function attachmentDraftError(items: readonly DraftAttachment[], attachError: string | null): string | null {
  const aggregate = aggregateAttachmentError(items);
  if (aggregate) return aggregate;
  const rejected = items.find(item => item.error !== null);
  if (rejected) return `${rejected.name}：${ATTACHMENT_ERROR_TEXT[rejected.error as NonNullable<DraftAttachment['error']>]}`;
  return attachError;
}
