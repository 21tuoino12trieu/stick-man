/**
 * Pure normalization & anti-spam helpers converting raw `tiktok-live-connector`
 * v2 payloads into the game's `TikTokLiveEvent` format.
 */

export function extractUser(raw) {
  const user = raw?.user ?? raw ?? {};
  const userId = String(user.userId ?? user.uniqueId ?? raw?.userId ?? raw?.uniqueId ?? 'anon');
  const username = String(
    user.nickname || user.uniqueId || raw?.nickname || raw?.uniqueId || 'Khán giả',
  ).slice(0, 32);
  const avatarUrl =
    user.profilePicture?.url?.[0] ??
    user.profilePictureUrl ??
    raw?.profilePictureUrl ??
    undefined;
  return { userId, username, avatarUrl };
}

export function normalizeChatEvent(raw) {
  const text = String(raw?.comment ?? raw?.text ?? '').trim();
  if (!text) return null;
  const { userId, username, avatarUrl } = extractUser(raw);
  return {
    type: 'comment',
    userId,
    username,
    text: text.slice(0, 120),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

export function normalizeLikeEvent(raw) {
  const count = Math.max(1, Math.min(50, Math.round(Number(raw?.likeCount ?? raw?.count ?? 1))));
  const { userId, username, avatarUrl } = extractUser(raw);
  return {
    type: 'like',
    userId,
    username,
    count,
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

/**
 * Normalizes a TikTok gift event.
 * For streakable gifts (giftType === 1), TikTok emits intermediate ticks with
 * `repeatEnd === false` followed by a final tick with `repeatEnd === true`.
 * We ignore intermediate ticks to avoid double-triggering skills.
 */
export function normalizeGiftEvent(raw) {
  const giftType = raw?.giftDetails?.giftType ?? raw?.giftType ?? 0;
  if (giftType === 1 && raw?.repeatEnd === false) {
    return null;
  }

  const { userId, username, avatarUrl } = extractUser(raw);
  const giftId = String(raw?.giftId ?? raw?.giftDetails?.id ?? 'unknown');
  const giftName = String(
    raw?.giftDetails?.giftName ?? raw?.giftName ?? 'Quà tặng',
  ).slice(0, 40);
  const unitCoins = Math.max(
    1,
    Math.round(Number(raw?.giftDetails?.diamondCount ?? raw?.diamondCount ?? raw?.coins ?? 1)),
  );
  const repeatCount = Math.max(1, Math.min(100, Math.round(Number(raw?.repeatCount ?? 1))));

  return {
    type: 'gift',
    userId,
    username,
    giftId,
    giftName,
    coins: unitCoins * repeatCount,
    repeatCount,
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

/**
 * Anti-spam aggregator for high-frequency Like events.
 * Batches incoming likes over `flushIntervalMs` so a flood of likes never
 * saturates the WebSocket or frontend event queue.
 */
export function createLikeAggregator(onFlush, flushIntervalMs = 350) {
  let pendingCount = 0;
  let lastUser = null;
  let timer = null;

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingCount <= 0 || !lastUser) return;
    const event = {
      type: 'like',
      userId: lastUser.userId,
      username: lastUser.username,
      count: Math.min(50, pendingCount),
      ...(lastUser.avatarUrl ? { avatarUrl: lastUser.avatarUrl } : {}),
    };
    pendingCount = 0;
    onFlush(event);
  }

  return {
    push(likeEvent) {
      if (!likeEvent) return;
      pendingCount += Math.max(1, likeEvent.count || 1);
      lastUser = likeEvent;
      if (pendingCount >= 25) {
        flush();
      } else if (!timer) {
        timer = setTimeout(flush, flushIntervalMs);
      }
    },
    flush,
    dispose() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pendingCount = 0;
      lastUser = null;
    },
  };
}
