// Adapted from DS Bot d104d9ca18d69a35460f14e15dff4d553181433a.
// Only local picker shapes/inks may reach the trusted SVG generator. No image URI.
import { useId, useMemo } from 'react';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { computeGroupAvatarLayout, resolveGroupAvatarTiles } from '../../../server/group-avatar.mjs';
import { characterMarkup, CHARACTER_COLORS, MASK_ID, PICKER_SHAPES, shapeOf } from '../visual/characters.js';
import { INKS } from '../visual/inks.js';
import { palette, useTheme } from '../ui/tokens';
import { PeopleIcon } from '../ui/icons';
import type { Avatar, Bot } from '../types';

export const DEFAULT_AVATAR: Readonly<Avatar> = Object.freeze({ shape: 'star', color: 'blue' });
const shapes = new Set<string>(PICKER_SHAPES);
const colors = new Set<string>(CHARACTER_COLORS);
const inks = INKS as Record<string, string[]>;
export function normalizeAvatar(value: unknown): Avatar {
  const look = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  return {
    shape: typeof look.shape === 'string' && shapes.has(look.shape) ? look.shape : DEFAULT_AVATAR.shape,
    color: typeof look.color === 'string' && colors.has(look.color) ? look.color : DEFAULT_AVATAR.color,
  };
}

// The trusted SVG of one character. `maskId` scopes the mask and gradient ids to this one mark, so
// two marks never resolve each other's definitions (Issue #136: every collage tile passes its own).
function characterSvgXml(shape: string, color: string, dark: boolean, maskId: string): string {
  const box = shapeOf(shape).size;
  const inner = characterMarkup(shape, color).replaceAll(MASK_ID, maskId)
    .replace(/var\(--bt-ink-(\w+)\)/g, (_match: string, name: string) => inks[name][dark ? 1 : 0]);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}">${inner}</svg>`;
}

export function Mark({ look, dark, size = 24 }: { look: unknown; dark: boolean; size?: number }) {
  const id = `pm${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { shape, color } = normalizeAvatar(look);
  const xml = useMemo(() => characterSvgXml(shape, color, dark, id), [shape, color, dark, id]);
  const frame = Number.isFinite(size) && size > 0 ? size : 24;
  return <View style={{ width: frame, height: frame }} pointerEvents="none"><SvgXml xml={xml} width={frame} height={frame} /></View>;
}

// Issue #136: a group Bot has no avatar of its own; its mark is the collage of its members' avatars.
// The geometry and the whitelist that decides a member tile come from server/group-avatar.mjs,
// the same module the Web and desktop collage use, so every client lays a group out identically.
export interface GroupAvatarMemberLike { botId?: string; id?: string; avatar?: Avatar | null }
export interface GroupAvatarBotLike { id: string; kind?: 'chat' | 'group'; avatar?: Avatar | null }
export interface GroupAvatarCell { x: number; y: number; size: number }
export interface GroupAvatarTile { key: string; avatar: Avatar | null }

const NO_MEMBERS: readonly GroupAvatarMemberLike[] = [];
const NO_BOTS: readonly GroupAvatarBotLike[] = [];
// The shared core is untyped JavaScript whose roster parameter reads as a mutable array.
const resolveTiles = resolveGroupAvatarTiles as unknown as (
  members: readonly GroupAvatarMemberLike[] | null, bots: readonly GroupAvatarBotLike[],
) => GroupAvatarTile[];
const layoutCells = computeGroupAvatarLayout as unknown as (count: number) => GroupAvatarCell[];

export function GroupMark({ members, bots, dark, size = 36, label = '' }: {
  members?: readonly GroupAvatarMemberLike[] | null;
  bots?: readonly GroupAvatarBotLike[];
  dark: boolean;
  size?: number;
  label?: string;
}) {
  // A live theme gives its palette when it matches the requested scheme; a unit test that renders
  // with `dark` alone and no provider still gets the right semantic colors.
  const theme = useTheme();
  const p = theme.dark === dark ? theme.p : palette(dark);
  const frame = Number.isFinite(size) && size > 0 ? size : 36;
  const baseId = `gp${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const roster = members ?? NO_MEMBERS;
  const loaded = bots ?? NO_BOTS;
  const tiles = useMemo(() => resolveTiles(roster, loaded), [roster, loaded]);
  const cells = useMemo(() => layoutCells(tiles.length), [tiles.length]);
  // One SVG per tile, each with ids of its own; a tile without a usable avatar is a neutral block
  // and never reaches the SVG generator.
  const markup = useMemo(() => tiles.map((tile, index) => tile.avatar
    ? characterSvgXml(tile.avatar.shape, tile.avatar.color, dark, `${baseId}_t${index}`)
    : null), [tiles, dark, baseId]);
  const named = label.trim().length > 0;
  return (
    <View
      testID="group-avatar"
      accessible={named}
      accessibilityRole={named ? 'image' : undefined}
      accessibilityLabel={named ? label : undefined}
      importantForAccessibility={named ? 'auto' : 'no-hide-descendants'}
      style={{
        width: frame, height: frame, borderRadius: Math.round(frame * 0.22), overflow: 'hidden',
        backgroundColor: p.hover, borderWidth: 1, borderColor: p.lineStrong, position: 'relative',
      }}
      pointerEvents="none"
    >
      {cells.length === 0 ? (
        <View testID="group-avatar-empty" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <PeopleIcon size={Math.round(frame * 0.5)} color={p.ink2} />
        </View>
      ) : cells.map((cell, index) => {
        const left = (cell.x / 100) * frame;
        const top = (cell.y / 100) * frame;
        const tileSize = (cell.size / 100) * frame;
        return (
          <View key={tiles[index].key} testID={tiles[index].avatar ? 'group-avatar-tile' : 'group-avatar-fallback'}
            style={{ position: 'absolute', left, top, width: tileSize, height: tileSize }}>
            {markup[index] ? <SvgXml xml={markup[index]!} width={tileSize} height={tileSize} /> : null}
            {tiles[index].avatar ? null : (
              <View style={{
                position: 'absolute', inset: 0, borderRadius: Math.round(tileSize * 0.3), backgroundColor: p.lineStrong,
              }} />
            )}
          </View>
        );
      })}
    </View>
  );
}

export interface BotMarkProps {
  bot: Pick<Bot, 'avatar'> & { kind?: 'chat' | 'group'; members?: readonly GroupAvatarMemberLike[] | null };
  members?: readonly GroupAvatarMemberLike[] | null;
  bots?: readonly GroupAvatarBotLike[];
  dark: boolean;
  size?: number;
  label?: string;
}

// A group Bot is dispatched to the collage; the avatar a cloud description still holds for an old
// group is ignored and never drawn. A chat Bot keeps its single mark.
export function BotMark({ bot, members, bots, dark, size = 36, label }: BotMarkProps) {
  if (bot?.kind === 'group') {
    return <GroupMark members={members ?? bot.members} bots={bots} dark={dark} size={size} label={label} />;
  }
  return <Mark look={bot?.avatar} dark={dark} size={size} />;
}
