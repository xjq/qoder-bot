import { useId } from 'react';
import { avatarMarkup, normalizeAvatar } from '../avatar.js';

export function BotAvatar({ avatar, size = 36, label = 'Bot头像' }) {
  const id = `avatar${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const look = normalizeAvatar(avatar);
  return <span role="img" aria-label={label} className="bt-mark" data-shape={look.shape} data-state="idle" style={{ width: size, height: size }}><svg viewBox="0 0 100 100" dangerouslySetInnerHTML={{ __html: avatarMarkup(look, id) }} /></span>;
}
