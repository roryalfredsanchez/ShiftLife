import { describe, expect, it } from 'vitest';
import {
  COMBINED_CALENDAR_VIEW_OPTIONS,
  DEFAULT_COMBINED_CALENDAR_VIEW_STYLE,
  DEFAULT_SEVEN_DAY_VIEW_STYLE,
  HOME_TILE_REGISTRY,
  SEVEN_DAY_VIEW_OPTIONS,
  decodeHomeLayout,
  encodeHomeLayout,
  getDefaultHomeLayout,
  nudgeVisibleTile,
  reorderHomeTiles,
  resolveCombinedCalendarViewStyle,
  resolveSevenDayViewStyle,
  setHomeTileSize,
  setHomeTileVisible,
} from './homeLayout';

describe('homeLayout & compact view preferences', () => {
  it('exposes exactly 7 compact options for both 7-Day View and Combined Calendar with clean defaults', () => {
    expect(SEVEN_DAY_VIEW_OPTIONS).toHaveLength(7);
    expect(COMBINED_CALENDAR_VIEW_OPTIONS).toHaveLength(7);
    expect(DEFAULT_SEVEN_DAY_VIEW_STYLE).toBe('week_strip');
    expect(DEFAULT_COMBINED_CALENDAR_VIEW_STYLE).toBe('compact_list');

    for (const opt of SEVEN_DAY_VIEW_OPTIONS) {
      expect(resolveSevenDayViewStyle(opt.id)).toBe(opt.id);
    }
    for (const opt of COMBINED_CALENDAR_VIEW_OPTIONS) {
      expect(resolveCombinedCalendarViewStyle(opt.id)).toBe(opt.id);
    }

    expect(resolveSevenDayViewStyle('unknown_style')).toBe(DEFAULT_SEVEN_DAY_VIEW_STYLE);
    expect(resolveSevenDayViewStyle(null)).toBe(DEFAULT_SEVEN_DAY_VIEW_STYLE);
    expect(resolveCombinedCalendarViewStyle('unknown_style')).toBe(
      DEFAULT_COMBINED_CALENDAR_VIEW_STYLE
    );
    expect(resolveCombinedCalendarViewStyle(undefined)).toBe(DEFAULT_COMBINED_CALENDAR_VIEW_STYLE);
  });

  it('builds a clean uncluttered default Home layout and round-trips encode/decode cleanly', () => {
    const defaults = getDefaultHomeLayout();
    expect(defaults).toHaveLength(HOME_TILE_REGISTRY.length);
    const visibleDefaultIds = defaults.filter((t) => t.visible).map((t) => t.id);
    expect(visibleDefaultIds).toEqual([
      'next_shift',
      'quick_stats',
      'seven_day',
      'days_off',
      'next_together',
      'reminders',
    ]);

    const encoded = encodeHomeLayout(defaults);
    expect(encoded).toHaveLength(HOME_TILE_REGISTRY.length);
    for (const entry of encoded) {
      expect(entry).toMatch(/^[a-z0-9_]{2,24}:[01]:[sml]$/);
    }
    expect(decodeHomeLayout(encoded)).toEqual(defaults);
  });

  it('sanitizes corrupt, duplicate, out-of-range, or partial encoded home layouts', () => {
    expect(decodeHomeLayout(undefined)).toEqual(getDefaultHomeLayout());
    expect(decodeHomeLayout([])).toEqual(getDefaultHomeLayout());
    expect(decodeHomeLayout(['invalid', 'next_shift:2:x', 'evil_tile:1:m'])).toEqual(
      getDefaultHomeLayout()
    );

    // next_together only allows 's' and 'm' — 'l' should clamp back to its defaultSize ('s')
    const decoded = decodeHomeLayout([
      'groceries:1:l',
      'next_together:1:l',
      'groceries:0:s', // duplicate should be ignored
      'malformed_entry',
    ]);
    expect(decoded[0]).toEqual({ id: 'groceries', visible: true, size: 'l' });
    expect(decoded[1]).toEqual({ id: 'next_together', visible: true, size: 's' });
    // All remaining registered tiles should still be appended with their defaults
    expect(decoded).toHaveLength(HOME_TILE_REGISTRY.length);
  });

  it('supports reordering, nudging visible tiles, hiding/showing, and size clamping', () => {
    const base = getDefaultHomeLayout();

    const reordered = reorderHomeTiles(base, 'reminders', 'next_shift');
    expect(reordered[0].id).toBe('reminders');
    expect(reordered[1].id).toBe('next_shift');

    // Nudge visible tile down & up
    const nudgedDown = nudgeVisibleTile(base, 'next_shift', 'down');
    expect(nudgedDown[0].id).toBe('quick_stats');
    expect(nudgedDown[1].id).toBe('next_shift');
    // Nudging first tile up is a no-op
    expect(nudgeVisibleTile(base, 'next_shift', 'up')).toEqual(base);

    // Visibility toggle
    const hidden = setHomeTileVisible(base, 'reminders', false);
    expect(hidden.find((t) => t.id === 'reminders')?.visible).toBe(false);

    // Size update respects allowedSizes
    const resizedOk = setHomeTileSize(base, 'days_off', 'l');
    expect(resizedOk.find((t) => t.id === 'days_off')?.size).toBe('l');
    const resizedClamped = setHomeTileSize(base, 'next_together', 'l');
    expect(resizedClamped.find((t) => t.id === 'next_together')?.size).toBe('s');
  });
});
