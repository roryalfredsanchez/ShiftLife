import type {
  CombinedCalendarViewStyle,
  HomeTileConfig,
  HomeTileId,
  HomeTileSize,
  SevenDayViewStyle,
} from '../types';

export interface ViewStyleOption<T extends string> {
  id: T;
  num: number;
  label: string;
  shortDesc: string;
}

export const SEVEN_DAY_VIEW_OPTIONS: ReadonlyArray<ViewStyleOption<SevenDayViewStyle>> = [
  {
    id: 'compact_list',
    num: 1,
    label: 'Compact List',
    shortDesc: 'Tight single-line rows with shift times & Together hours',
  },
  {
    id: 'week_strip',
    num: 2,
    label: 'Week Strip',
    shortDesc: '7-day strip with shift codes & selected-day detail below',
  },
  {
    id: 'slim_timeline',
    num: 3,
    label: 'Slim Timeline',
    shortDesc: 'Compact 24h horizontal bars with Together highlights',
  },
  {
    id: 'mini_cards',
    num: 4,
    label: '2-Col Mini Cards',
    shortDesc: 'Compact 2-column grid showing all 7 days at a glance',
  },
  {
    id: 'matrix',
    num: 5,
    label: '7-Day Matrix',
    shortDesc: 'Dense 7-column grid of You, Partner & Together hours',
  },
  {
    id: 'grouped_runs',
    num: 6,
    label: 'Grouped Runs',
    shortDesc: 'Collapses consecutive matching shifts & rest blocks',
  },
  {
    id: 'vertical_columns',
    num: 7,
    label: 'Vertical Columns',
    shortDesc: '7 vertical 00–24 day columns for overnight clarity',
  },
];

export const COMBINED_CALENDAR_VIEW_OPTIONS: ReadonlyArray<
  ViewStyleOption<CombinedCalendarViewStyle>
> = [
  {
    id: 'compact_list',
    num: 1,
    label: 'Compact List',
    shortDesc: 'Single-line rows for You, Partner & Together hours',
  },
  {
    id: 'week_strip',
    num: 2,
    label: 'Week Strip',
    shortDesc: '7-column stacked You/Partner strip with day detail below',
  },
  {
    id: 'slim_timeline',
    num: 3,
    label: 'Slim Dual Timeline',
    shortDesc: 'Compact 24h dual lanes with travel/sleep & Together bands',
  },
  {
    id: 'split_month',
    num: 4,
    label: 'Split-Cell Month',
    shortDesc: '4-week grid with top/bottom split cells for You & Partner',
  },
  {
    id: 'together_first',
    num: 5,
    label: 'Together-First',
    shortDesc: 'Leads with teal Together windows beside shift codes',
  },
  {
    id: 'side_table',
    num: 6,
    label: 'Side-by-Side Table',
    shortDesc: 'Clean 3-column Date | You | Partner schedule table',
  },
  {
    id: 'overlap_ribbon',
    num: 7,
    label: 'Overlap Ribbon',
    shortDesc: 'Ultra-dense 24h heatbars highlighting Together windows',
  },
];

export const DEFAULT_SEVEN_DAY_VIEW_STYLE: SevenDayViewStyle = 'week_strip';
export const DEFAULT_COMBINED_CALENDAR_VIEW_STYLE: CombinedCalendarViewStyle = 'compact_list';

const VALID_SEVEN_DAY_STYLES = new Set<string>(SEVEN_DAY_VIEW_OPTIONS.map((o) => o.id));
const VALID_COMBINED_STYLES = new Set<string>(COMBINED_CALENDAR_VIEW_OPTIONS.map((o) => o.id));

export function resolveSevenDayViewStyle(raw: unknown): SevenDayViewStyle {
  if (typeof raw === 'string' && VALID_SEVEN_DAY_STYLES.has(raw)) {
    return raw as SevenDayViewStyle;
  }
  return DEFAULT_SEVEN_DAY_VIEW_STYLE;
}

export function resolveCombinedCalendarViewStyle(raw: unknown): CombinedCalendarViewStyle {
  if (typeof raw === 'string' && VALID_COMBINED_STYLES.has(raw)) {
    return raw as CombinedCalendarViewStyle;
  }
  return DEFAULT_COMBINED_CALENDAR_VIEW_STYLE;
}

export interface HomeTileMeta {
  id: HomeTileId;
  label: string;
  description: string;
  allowedSizes: HomeTileSize[];
  defaultSize: HomeTileSize;
  defaultVisible: boolean;
  /** When true and size === 's', renders half-width (col-span-1 in 2-col grid) so two small tiles pair neatly */
  halfWidthOnSmall: boolean;
}

export const HOME_TILE_REGISTRY: ReadonlyArray<HomeTileMeta> = [
  {
    id: 'next_shift',
    label: 'Next Shift',
    description: 'Live countdown to your current or upcoming shift',
    allowedSizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    defaultVisible: true,
    halfWidthOnSmall: false,
  },
  {
    id: 'seven_day',
    label: '7-Day View',
    description: 'Your next 7 days using your chosen compact template',
    allowedSizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    defaultVisible: true,
    halfWidthOnSmall: false,
  },
  {
    id: 'days_off',
    label: 'Days Off',
    description: 'Next rest run and annual leave balance',
    allowedSizes: ['s', 'm', 'l'],
    defaultSize: 's',
    defaultVisible: true,
    halfWidthOnSmall: true,
  },
  {
    id: 'next_together',
    label: 'Time Together',
    description: 'Next shared free window with your partner',
    allowedSizes: ['s', 'm'],
    defaultSize: 's',
    defaultVisible: true,
    halfWidthOnSmall: true,
  },
  {
    id: 'reminders',
    label: 'Reminders',
    description: 'Upcoming private and shared schedule reminders',
    allowedSizes: ['s', 'm', 'l'],
    defaultSize: 's',
    defaultVisible: true,
    halfWidthOnSmall: false,
  },
  {
    id: 'groceries',
    label: 'Grocery List',
    description: 'Quick check-off for shared or personal shopping items',
    allowedSizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    defaultVisible: false,
    halfWidthOnSmall: false,
  },
  {
    id: 'next_trip',
    label: 'Next Trip',
    description: 'Countdown and packing progress for your next trip',
    allowedSizes: ['s', 'm'],
    defaultSize: 's',
    defaultVisible: false,
    halfWidthOnSmall: true,
  },
  {
    id: 'quick_stats',
    label: 'Quick Stats',
    description: 'Leave balance, 7-day sleep average & open tasks',
    allowedSizes: ['s', 'm'],
    defaultSize: 's',
    defaultVisible: false,
    halfWidthOnSmall: false,
  },
];

export const HOME_TILE_META_MAP: Record<HomeTileId, HomeTileMeta> = HOME_TILE_REGISTRY.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<HomeTileId, HomeTileMeta>
);

const VALID_TILE_IDS = new Set<string>(HOME_TILE_REGISTRY.map((t) => t.id));
const HOME_LAYOUT_ENTRY_RE = /^([a-z0-9_]{2,24}):([01]):([sml])$/;

export function getDefaultHomeLayout(): HomeTileConfig[] {
  return HOME_TILE_REGISTRY.map((meta) => ({
    id: meta.id,
    visible: meta.defaultVisible,
    size: meta.defaultSize,
  }));
}

function clampSizeForTile(id: HomeTileId, size: HomeTileSize): HomeTileSize {
  const meta = HOME_TILE_META_MAP[id];
  if (meta.allowedSizes.includes(size)) return size;
  return meta.defaultSize;
}

export function encodeHomeLayout(tiles: HomeTileConfig[]): string[] {
  const seen = new Set<HomeTileId>();
  const out: string[] = [];
  for (const tile of tiles) {
    if (!VALID_TILE_IDS.has(tile.id) || seen.has(tile.id)) continue;
    seen.add(tile.id);
    const safeSize = clampSizeForTile(tile.id, tile.size);
    out.push(`${tile.id}:${tile.visible ? '1' : '0'}:${safeSize}`);
  }
  for (const meta of HOME_TILE_REGISTRY) {
    if (!seen.has(meta.id)) {
      out.push(`${meta.id}:${meta.defaultVisible ? '1' : '0'}:${meta.defaultSize}`);
    }
  }
  return out.slice(0, 12);
}

export function decodeHomeLayout(encoded?: string[] | null): HomeTileConfig[] {
  if (!Array.isArray(encoded) || encoded.length === 0) {
    return getDefaultHomeLayout();
  }
  const seen = new Set<HomeTileId>();
  const result: HomeTileConfig[] = [];
  for (const raw of encoded) {
    if (typeof raw !== 'string') continue;
    const match = HOME_LAYOUT_ENTRY_RE.exec(raw.trim());
    if (!match) continue;
    const [, idStr, visStr, sizeStr] = match;
    if (!VALID_TILE_IDS.has(idStr)) continue;
    const id = idStr as HomeTileId;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      visible: visStr === '1',
      size: clampSizeForTile(id, sizeStr as HomeTileSize),
    });
  }
  if (result.length === 0) return getDefaultHomeLayout();
  for (const meta of HOME_TILE_REGISTRY) {
    if (!seen.has(meta.id)) {
      result.push({
        id: meta.id,
        visible: meta.defaultVisible,
        size: meta.defaultSize,
      });
    }
  }
  return result;
}

export function reorderHomeTiles(
  tiles: HomeTileConfig[],
  draggedId: HomeTileId,
  targetId: HomeTileId
): HomeTileConfig[] {
  if (draggedId === targetId) return tiles;
  const fromIdx = tiles.findIndex((t) => t.id === draggedId);
  const toIdx = tiles.findIndex((t) => t.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return tiles;
  const next = [...tiles];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function nudgeVisibleTile(
  tiles: HomeTileConfig[],
  tileId: HomeTileId,
  direction: 'up' | 'down'
): HomeTileConfig[] {
  const visibleIds = tiles.filter((t) => t.visible).map((t) => t.id);
  const pos = visibleIds.indexOf(tileId);
  if (pos === -1) return tiles;
  const swapPos = direction === 'up' ? pos - 1 : pos + 1;
  if (swapPos < 0 || swapPos >= visibleIds.length) return tiles;
  return reorderHomeTiles(tiles, tileId, visibleIds[swapPos]);
}

export function setHomeTileVisible(
  tiles: HomeTileConfig[],
  tileId: HomeTileId,
  visible: boolean
): HomeTileConfig[] {
  return tiles.map((t) => (t.id === tileId ? { ...t, visible } : t));
}

export function setHomeTileSize(
  tiles: HomeTileConfig[],
  tileId: HomeTileId,
  size: HomeTileSize
): HomeTileConfig[] {
  const safe = clampSizeForTile(tileId, size);
  return tiles.map((t) => (t.id === tileId ? { ...t, size: safe } : t));
}

export interface CachedUserViewPrefs {
  sevenDayViewStyle: SevenDayViewStyle;
  combinedCalendarViewStyle: CombinedCalendarViewStyle;
  homeLayout: string[];
}

function prefsStorageKey(uid: string): string {
  return `shiftlife_view_prefs_v1_${uid}`;
}

export function loadCachedViewPrefs(uid: string | null | undefined): CachedUserViewPrefs | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(prefsStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedUserViewPrefs>;
    return {
      sevenDayViewStyle: resolveSevenDayViewStyle(parsed.sevenDayViewStyle),
      combinedCalendarViewStyle: resolveCombinedCalendarViewStyle(parsed.combinedCalendarViewStyle),
      homeLayout: encodeHomeLayout(decodeHomeLayout(parsed.homeLayout)),
    };
  } catch {
    return null;
  }
}

export function saveCachedViewPrefs(uid: string | null | undefined, prefs: CachedUserViewPrefs): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(prefsStorageKey(uid), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
