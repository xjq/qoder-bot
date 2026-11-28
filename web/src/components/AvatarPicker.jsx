import { AVATAR_COLORS, AVATAR_SHAPES, normalizeAvatar } from '../avatar.js';
import { paintCss } from '../dsbot-ui/inks.js';
import { BotAvatar } from './BotAvatar.jsx';
import { ShapeRing } from './ShapeRing.jsx';

export function AvatarPicker({ value, onChange, disabled = false }) {
  const look = normalizeAvatar(value);
  return <div className="bt-create-looks">
    <div className="bt-shapes" role="group" aria-label="头像形状">
      {Array.from({ length: 4 }, (_, row) => <div key={row} className="bt-shape-row">{AVATAR_SHAPES.slice(row * 5, row * 5 + 5).map(shape => <button key={shape} type="button" disabled={disabled} className="bt-shape" aria-label={`头像形状 ${shape}`} aria-pressed={look.shape === shape} onClick={() => onChange({ ...look, shape })}><ShapeRing shape={shape} /><BotAvatar avatar={{ ...look, shape }} size={36} label={shape} /></button>)}</div>)}
    </div>
    <div className="bt-colors" role="group" aria-label="头像颜色">{AVATAR_COLORS.map(color => <button key={color} type="button" className="bt-color" disabled={disabled} aria-label={`头像颜色 ${color}`} aria-pressed={look.color === color} onClick={() => onChange({ ...look, color })}><span style={{ background: paintCss(color) }} /></button>)}</div>
  </div>;
}
