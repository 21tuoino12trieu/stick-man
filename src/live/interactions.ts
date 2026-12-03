import type { LiveFaction } from './match-loop';

export type SmallGiftVariant = 'revenge_combo' | 'lightning' | 'heal';
export type LargeGiftVariant = 'energy_beam' | 'meteor';
export type GiftTier = 'small' | 'medium' | 'large';

export interface CommentEvent {
  type: 'comment';
  userId: string;
  username: string;
  text: string;
  avatarUrl?: string;
}

export interface LikeEvent {
  type: 'like';
  userId: string;
  username: string;
  count: number;
  avatarUrl?: string;
  factionHint?: LiveFaction;
}

export interface GiftEvent {
  type: 'gift';
  userId: string;
  username: string;
  giftId: string;
  giftName: string;
  coins: number;
  repeatCount?: number;
  avatarUrl?: string;
  factionHint?: LiveFaction;
  variantHint?: SmallGiftVariant | LargeGiftVariant;
}

export type TikTokLiveEvent = CommentEvent | LikeEvent | GiftEvent;

export interface ViewerScoreEntry {
  userId: string;
  username: string;
  faction: LiveFaction;
  points: number;
}

export interface InteractionAction {
  kind:
    | 'faction_boost'
    | 'like_charge'
    | 'small_skill'
    | 'super_form'
    | 'ultimate_skill';
  faction: LiveFaction;
  userId: string;
  username: string;
  avatarUrl?: string;
  energyDelta?: number;
  likeCount?: number;
  coins?: number;
  giftName?: string;
  smallVariant?: SmallGiftVariant;
  largeVariant?: LargeGiftVariant;
}

export interface InteractionStoreState {
  factions: Map<string, LiveFaction>;
  scores: Map<string, ViewerScoreEntry>;
  maxTrackedUsers: number;
  mvp: ViewerScoreEntry | null;
}

const DEFAULT_MAX_TRACKED_USERS = 5000;
const COMMENT_FACTION_ENERGY = 4;
const COMMENT_MVP_POINTS = 5;
const LIKE_MVP_POINTS_PER_HEART = 2;
const MAX_LIKE_COUNT = 50;
const MAX_GIFT_REPEAT = 100;

const SMALL_VARIANTS: readonly SmallGiftVariant[] = ['revenge_combo', 'lightning', 'heal'];

const lastVariantsByStore = new WeakMap<
  InteractionStoreState,
  { small?: SmallGiftVariant; large?: LargeGiftVariant }
>();

const RED_EXACT = new Set(['1', 'đỏ', 'do', 'red']);
const BLUE_EXACT = new Set(['2', 'xanh', 'blue']);
const RED_PHRASE_RE = /(?<![\p{L}\p{N}])(?:phe\s+(?:1|đỏ|do)|team\s+(?:1|red))(?![\p{L}\p{N}])/u;
const BLUE_PHRASE_RE = /(?<![\p{L}\p{N}])(?:phe\s+(?:2|xanh)|team\s+(?:2|blue))(?![\p{L}\p{N}])/u;

export function createInteractionStore(maxTrackedUsers = DEFAULT_MAX_TRACKED_USERS): InteractionStoreState {
  const cap = Number.isFinite(maxTrackedUsers) && maxTrackedUsers > 0 ? Math.floor(maxTrackedUsers) : DEFAULT_MAX_TRACKED_USERS;
  return {
    factions: new Map<string, LiveFaction>(),
    scores: new Map<string, ViewerScoreEntry>(),
    maxTrackedUsers: cap,
    mvp: null,
  };
}

export function parseCommentFaction(text: string): LiveFaction | null {
  if (typeof text !== 'string') return null;
  const normalized = text.trim().toLowerCase().normalize('NFC');
  if (!normalized) return null;

  const isRed = RED_EXACT.has(normalized) || RED_PHRASE_RE.test(normalized);
  const isBlue = BLUE_EXACT.has(normalized) || BLUE_PHRASE_RE.test(normalized);

  if (isRed && !isBlue) return 'red';
  if (isBlue && !isRed) return 'blue';
  return null;
}

export function classifyGiftTier(coins: number): GiftTier {
  if (coins >= 200) return 'large';
  if (coins >= 30) return 'medium';
  return 'small';
}

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function setTrackedFaction(
  store: InteractionStoreState,
  userId: string,
  faction: LiveFaction,
): void {
  if (store.factions.has(userId)) {
    store.factions.delete(userId);
  }
  store.factions.set(userId, faction);
  while (store.factions.size > store.maxTrackedUsers) {
    const oldestKey = store.factions.keys().next().value;
    if (oldestKey === undefined) break;
    store.factions.delete(oldestKey);
  }
}

export function resolveFaction(
  store: InteractionStoreState,
  userId: string,
  factionHint?: LiveFaction,
): LiveFaction {
  if (factionHint === 'blue' || factionHint === 'red') {
    if (!store.factions.has(userId)) {
      setTrackedFaction(store, userId, factionHint);
    }
    return factionHint;
  }

  const existing = store.factions.get(userId);
  if (existing !== undefined) {
    setTrackedFaction(store, userId, existing);
    return existing;
  }

  const assigned: LiveFaction = fnv1a32(userId) % 2 === 0 ? 'blue' : 'red';
  setTrackedFaction(store, userId, assigned);
  return assigned;
}

export function selectSmallGiftVariant(
  giftName: string,
  giftId: string,
  variantHint?: SmallGiftVariant | LargeGiftVariant,
  lastVariant?: SmallGiftVariant,
): SmallGiftVariant {
  if (variantHint === 'revenge_combo' || variantHint === 'lightning' || variantHint === 'heal') {
    return variantHint;
  }

  const combined = `${giftName ?? ''} ${giftId ?? ''}`.trim().toLowerCase().normalize('NFC');
  if (combined.includes('hoa hồng') || combined.includes('rose') || combined.includes('combo')) {
    return 'revenge_combo';
  }
  if (combined.includes('sét') || combined.includes('lightning') || combined.includes('thunder')) {
    return 'lightning';
  }
  if (combined.includes('tim') || combined.includes('heal') || combined.includes('hồi')) {
    return 'heal';
  }

  if (lastVariant) {
    const idx = SMALL_VARIANTS.indexOf(lastVariant);
    if (idx >= 0) {
      return SMALL_VARIANTS[(idx + 1) % SMALL_VARIANTS.length];
    }
  }
  return SMALL_VARIANTS[0];
}

export function selectLargeGiftVariant(
  giftName: string,
  giftId: string,
  variantHint?: SmallGiftVariant | LargeGiftVariant,
  lastVariant?: LargeGiftVariant,
): LargeGiftVariant {
  if (variantHint === 'energy_beam' || variantHint === 'meteor') {
    return variantHint;
  }

  const combined = `${giftName ?? ''} ${giftId ?? ''}`.trim().toLowerCase().normalize('NFC');
  if (combined.includes('meteor') || combined.includes('thiên thạch')) {
    return 'meteor';
  }
  if (combined.includes('beam') || combined.includes('kamehameha') || combined.includes('tia')) {
    return 'energy_beam';
  }

  return lastVariant === 'energy_beam' ? 'meteor' : 'energy_beam';
}

export function truncateDisplayName(name: string, maxLen = 18): string {
  const safeMax = Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : 18;
  const trimmed = typeof name === 'string' ? name.trim() : '';
  const resolved = trimmed.length > 0 ? trimmed : 'Khán giả';
  if (resolved.length <= safeMax) return resolved;
  if (safeMax === 1) return resolved.slice(0, 1);
  return `${resolved.slice(0, safeMax - 1)}…`;
}

export function getMvpStatusText(store: InteractionStoreState): string {
  if (!store.mvp) return 'Chờ MVP khán giả...';
  const factionLabel = store.mvp.faction === 'blue' ? 'XANH' : 'ĐỎ';
  return `${truncateDisplayName(store.mvp.username)} (${factionLabel} · ${store.mvp.points}đ)`;
}

function recordViewerPoints(
  store: InteractionStoreState,
  userId: string,
  username: string,
  faction: LiveFaction,
  pointsDelta: number,
): void {
  const prev = store.scores.get(userId);
  const nextEntry: ViewerScoreEntry = {
    userId,
    username,
    faction,
    points: (prev?.points ?? 0) + pointsDelta,
  };

  if (prev) {
    store.scores.delete(userId);
  }
  store.scores.set(userId, nextEntry);

  while (store.scores.size > store.maxTrackedUsers) {
    let evicted = false;
    for (const key of store.scores.keys()) {
      if (store.mvp && key === store.mvp.userId && store.maxTrackedUsers > 1) {
        continue;
      }
      store.scores.delete(key);
      evicted = true;
      break;
    }
    if (!evicted) break;
  }

  if (!store.mvp || nextEntry.userId === store.mvp.userId || nextEntry.points > store.mvp.points) {
    store.mvp = { ...nextEntry };
  }
}

function getLastVariants(store: InteractionStoreState): { small?: SmallGiftVariant; large?: LargeGiftVariant } {
  let state = lastVariantsByStore.get(store);
  if (!state) {
    state = {};
    lastVariantsByStore.set(store, state);
  }
  return state;
}

export function ingestTikTokEvent(
  store: InteractionStoreState,
  event: TikTokLiveEvent,
): InteractionAction | null {
  if (!event || typeof event !== 'object') return null;
  if (typeof event.userId !== 'string' || event.userId.trim().length === 0) return null;

  const userId = event.userId.trim();
  const username =
    typeof event.username === 'string' && event.username.trim().length > 0
      ? event.username.trim()
      : 'Khán giả';
  const avatarUrl = typeof event.avatarUrl === 'string' && event.avatarUrl.trim().length > 0
    ? event.avatarUrl.trim()
    : undefined;

  if (event.type === 'comment') {
    const faction = parseCommentFaction(event.text);
    if (!faction) return null;

    setTrackedFaction(store, userId, faction);
    recordViewerPoints(store, userId, username, faction, COMMENT_MVP_POINTS);

    return {
      kind: 'faction_boost',
      faction,
      userId,
      username,
      avatarUrl,
      energyDelta: COMMENT_FACTION_ENERGY,
    };
  }

  if (event.type === 'like') {
    if (!Number.isFinite(event.count) || event.count <= 0) return null;
    const likeCount = Math.min(MAX_LIKE_COUNT, Math.max(1, Math.round(event.count)));
    const faction = resolveFaction(store, userId, event.factionHint);
    recordViewerPoints(store, userId, username, faction, LIKE_MVP_POINTS_PER_HEART * likeCount);

    return {
      kind: 'like_charge',
      faction,
      userId,
      username,
      avatarUrl,
      likeCount,
      energyDelta: LIKE_MVP_POINTS_PER_HEART * likeCount,
    };
  }

  if (event.type === 'gift') {
    if (!Number.isFinite(event.coins) || event.coins <= 0) return null;
    const repeatCount =
      event.repeatCount !== undefined && Number.isFinite(event.repeatCount)
        ? Math.min(MAX_GIFT_REPEAT, Math.max(1, Math.round(event.repeatCount)))
        : 1;
    const faction = resolveFaction(store, userId, event.factionHint);
    const tier = classifyGiftTier(event.coins);
    const points = Math.round(event.coins) * repeatCount;
    recordViewerPoints(store, userId, username, faction, points);

    const lastVariants = getLastVariants(store);

    if (tier === 'large') {
      const largeVariant = selectLargeGiftVariant(
        event.giftName ?? '',
        event.giftId ?? '',
        event.variantHint,
        lastVariants.large,
      );
      lastVariants.large = largeVariant;
      return {
        kind: 'ultimate_skill',
        faction,
        userId,
        username,
        avatarUrl,
        coins: event.coins,
        giftName: event.giftName,
        largeVariant,
      };
    }

    if (tier === 'medium') {
      return {
        kind: 'super_form',
        faction,
        userId,
        username,
        avatarUrl,
        coins: event.coins,
        giftName: event.giftName,
      };
    }

    const smallVariant = selectSmallGiftVariant(
      event.giftName ?? '',
      event.giftId ?? '',
      event.variantHint,
      lastVariants.small,
    );
    lastVariants.small = smallVariant;
    return {
      kind: 'small_skill',
      faction,
      userId,
      username,
      avatarUrl,
      coins: event.coins,
      giftName: event.giftName,
      smallVariant,
    };
  }

  return null;
}
