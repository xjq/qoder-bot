import { useId } from 'react';
import { PeopleIcon } from '../dsbot-ui/icons.jsx';
import { avatarMarkup } from '../avatar.js';
import { computeGroupAvatarLayout, resolveGroupAvatarTiles } from '../group-avatar.js';
import { BotAvatar } from './BotAvatar.jsx';

// Issue #134: a group has no avatar of its own. Its mark is the collage of its members'
// avatars, laid out by group-avatar.js; a group with no known member shows the people
// placeholder instead of borrowing a character. Every tile gets its own mask and
// gradient id, so collages on one page never resolve to another mark's definitions.
export function GroupAvatar({ members, bots, size = 36, label = '' }) {
  const id = `group${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const tiles = resolveGroupAvatarTiles(members, bots);
  const cells = computeGroupAvatarLayout(tiles.length);
  const place = cell => ({ left: `${cell.x}%`, top: `${cell.y}%`, width: `${cell.size}%`, height: `${cell.size}%` });
  return <span role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'} className="qb-group-avatar" data-tiles={tiles.length} style={{ width: size, height: size }}>
    {tiles.length
      ? cells.map((cell, index) => <span key={tiles[index].key} className={tiles[index].avatar ? 'qb-group-avatar-tile' : 'qb-group-avatar-fallback'} aria-hidden="true" style={place(cell)}>
        {tiles[index].avatar && <svg viewBox="0 0 100 100" dangerouslySetInnerHTML={{ __html: avatarMarkup(tiles[index].avatar, `${id}_t${index}`) }} />}
      </span>)
      : <span className="qb-group-avatar-empty" aria-hidden="true"><PeopleIcon /></span>}
  </span>;
}

// The mark of either kind of Bot: a chat Bot keeps its single avatar, a group Bot gets the
// collage of `members` (an authoritative roster or a list summary) or of its own summary.
export function EntityAvatar({ bot, members = null, bots, size, label = 'Bot头像' }) {
  if (bot?.kind !== 'group') return <BotAvatar avatar={bot?.avatar} size={size} label={label} />;
  return <GroupAvatar members={members ?? bot?.members} bots={bots} size={size} label={label} />;
}
