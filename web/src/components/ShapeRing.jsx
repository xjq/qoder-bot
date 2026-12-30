// Adapted from DS-Bot d104d9ca18d69a35460f14e15dff4d553181433a bot-settings.js; Apache-2.0, Copyright 2026 Fei2411 and contributors; React IDs changed.
// Issue #138: the ring now traces the geometric silhouettes from avatar.js.
import { useId } from 'react';
import { avatarRingMarkup } from '../avatar.js';

export function ShapeRing({ shape, size = 36 }) {
  const maskId = `shape-ring${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return <svg className="bt-ring" viewBox="0 0 100 100" aria-hidden="true" dangerouslySetInnerHTML={{ __html: avatarRingMarkup(shape, maskId, size) }} />;
}
