import { describe, expect, it, vi } from 'vitest';
import { resolveBridgeUrl } from '../../src/live/bridge';
// @ts-expect-error ESM server helper tested directly in Vitest
import { createLikeAggregator, normalizeChatEvent, normalizeGiftEvent, normalizeLikeEvent } from '../../server/event-normalizer.mjs';

describe('TikTok LIVE Bridge URL resolution', () => {
  it('stays disabled on Vite dev/preview ports unless explicitly opted in', () => {
    expect(resolveBridgeUrl('?mode=live', { protocol: 'http:', host: '127.0.0.1:5173', port: '5173' })).toBeNull();
    expect(resolveBridgeUrl('?mode=live&bridge=0', { protocol: 'http:', host: '127.0.0.1:3001', port: '3001' })).toBeNull();
  });

  it('auto-connects when served from bridge port 3001 or when ?bridge=1 is set', () => {
    expect(resolveBridgeUrl('?mode=live', { protocol: 'http:', host: '127.0.0.1.nip.io:3001', port: '3001' }))
      .toBe('ws://127.0.0.1.nip.io:3001/ws');
    expect(resolveBridgeUrl('?mode=live&bridge=1', { protocol: 'http:', host: '127.0.0.1:5173', port: '5173' }))
      .toBe('ws://127.0.0.1:3001/ws');
    expect(resolveBridgeUrl('?mode=live&bridge=http://127.0.0.1:4000', { protocol: 'http:', host: '127.0.0.1:5173', port: '5173' }))
      .toBe('ws://127.0.0.1:4000/ws');
  });
});

describe('TikTok LIVE event normalizer & like anti-spam aggregator', () => {
  it('normalizes TikTok v2 chat and like payloads cleanly', () => {
    const chat = normalizeChatEvent({
      comment: 'đỏ',
      user: { userId: 'u1', nickname: 'Minh Anh', profilePicture: { url: ['https://cdn/a.jpg'] } },
    });
    expect(chat).toEqual({
      type: 'comment',
      userId: 'u1',
      username: 'Minh Anh',
      text: 'đỏ',
      avatarUrl: 'https://cdn/a.jpg',
    });

    const like = normalizeLikeEvent({
      likeCount: 15,
      user: { userId: 'u2', uniqueId: 'fan_xanh' },
    });
    expect(like).toEqual({
      type: 'like',
      userId: 'u2',
      username: 'fan_xanh',
      count: 15,
    });
  });

  it('deduplicates streakable TikTok gifts until repeatEnd === true', () => {
    const midStreak = normalizeGiftEvent({
      giftId: 5655,
      repeatCount: 3,
      repeatEnd: false,
      giftDetails: { giftType: 1, giftName: 'Rose', diamondCount: 1 },
      user: { userId: 'u3', nickname: 'VIP' },
    });
    expect(midStreak).toBeNull();

    const finalStreak = normalizeGiftEvent({
      giftId: 5655,
      repeatCount: 5,
      repeatEnd: true,
      giftDetails: { giftType: 1, giftName: 'Rose', diamondCount: 1 },
      user: { userId: 'u3', nickname: 'VIP' },
    });
    expect(finalStreak).toEqual({
      type: 'gift',
      userId: 'u3',
      username: 'VIP',
      giftId: '5655',
      giftName: 'Rose',
      coins: 5,
      repeatCount: 5,
    });
  });

  it('batches rapid likes into bounded flushes via createLikeAggregator', () => {
    vi.useFakeTimers();
    const flushed: unknown[] = [];
    const agg = createLikeAggregator((ev: unknown) => flushed.push(ev), 300);

    agg.push({ type: 'like', userId: 'u1', username: 'A', count: 5 });
    agg.push({ type: 'like', userId: 'u2', username: 'B', count: 7 });
    expect(flushed).toHaveLength(0);

    vi.advanceTimersByTime(300);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]).toMatchObject({ type: 'like', userId: 'u2', count: 12 });

    agg.dispose();
    vi.useRealTimers();
  });
});
