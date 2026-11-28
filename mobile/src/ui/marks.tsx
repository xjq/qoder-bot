// Adapted from DS Bot d104d9ca18d69a35460f14e15dff4d553181433a.
// Only local picker shapes/inks may reach the trusted SVG generator. No image URI.
import { useId, useMemo } from 'react';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { characterMarkup, CHARACTER_COLORS, MASK_ID, PICKER_SHAPES, shapeOf } from '../visual/characters.js';
import { INKS } from '../visual/inks.js';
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

export function Mark({ look, dark, size = 24 }: { look: unknown; dark: boolean; size?: number }) {
  const id = `pm${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { shape, color } = normalizeAvatar(look);
  const xml = useMemo(() => {
    const box = shapeOf(shape).size;
    const inner = characterMarkup(shape, color).replaceAll(MASK_ID, id)
      .replace(/var\(--bt-ink-(\w+)\)/g, (_match: string, name: string) => inks[name][dark ? 1 : 0]);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}">${inner}</svg>`;
  }, [shape, color, dark, id]);
  const frame = Number.isFinite(size) && size > 0 ? size : 24;
  return <View style={{ width: frame, height: frame }} pointerEvents="none"><SvgXml xml={xml} width={frame} height={frame} /></View>;
}

export function BotMark({ bot, dark, size = 36 }: { bot: Bot; dark: boolean; size?: number }) {
  return <Mark look={bot.avatar} dark={dark} size={size} />;
}
