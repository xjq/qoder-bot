// Adapted from DS-Bot d104d9ca18d69a35460f14e15dff4d553181433a bot-settings.js; Apache-2.0, Copyright 2026 Fei2411 and contributors; React IDs changed.
import { useId } from 'react';
import { bodyOf, holes, maskBox, shapeOf } from '../dsbot-ui/characters.js';

export function ShapeRing({ shape, size = 36 }) {
  const maskId = `shape-ring${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const def = shapeOf(shape);
  const unit = def.size / size;
  const markup = `<defs><mask id="${maskId}" ${maskBox(def.size)}>${holes(def, `<g stroke="#000" stroke-width="${6 * unit}" stroke-linejoin="round">${bodyOf(def, '#000', true)}</g>`)}</mask></defs><g mask="url(#${maskId})" stroke="currentColor" stroke-width="${8 * unit}" stroke-linejoin="round">${bodyOf(def, 'currentColor', true)}</g>`;
  return <svg className="bt-ring" viewBox={`0 0 ${def.size} ${def.size}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}
