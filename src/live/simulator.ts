import type { TikTokLiveEvent } from './interactions';
import type { LiveFaction } from './match-loop';

export interface SimulatorCallbacks {
  onEvent: (event: TikTokLiveEvent) => void;
  onUnlockAudio: () => void;
  onToggleMute: () => boolean;
}

function buildSimulatedEvents(action: string, faction: LiveFaction): TikTokLiveEvent[] {
  const targetName = faction === 'blue' ? 'Khán giả Xanh' : 'Khán giả Đỏ';
  const factionLabel = faction === 'blue' ? 'Xanh' : 'Đỏ';

  switch (action) {
    case 'comment-blue':
      return [{ type: 'comment', userId: 'sim-blue-fan', username: 'Fan Phe Xanh', text: '2' }];
    case 'comment-red':
      return [{ type: 'comment', userId: 'sim-red-fan', username: 'Fan Phe Đỏ', text: '1' }];
    case 'like-burst':
      return [{ type: 'like', userId: `sim-like-${faction}`, username: targetName, count: 13, factionHint: faction }];
    case 'like-full':
      return [{ type: 'like', userId: `sim-like-${faction}`, username: targetName, count: 50, factionHint: faction }];
    case 'small-combo':
      return [{
        type: 'gift',
        userId: `sim-gift-${faction}`,
        username: targetName,
        giftId: 'rose',
        giftName: 'Hoa hồng',
        coins: 1,
        factionHint: faction,
        variantHint: 'revenge_combo',
      }];
    case 'small-lightning':
      return [{
        type: 'gift',
        userId: `sim-gift-${faction}`,
        username: targetName,
        giftId: 'lightning',
        giftName: 'Sét đánh',
        coins: 5,
        factionHint: faction,
        variantHint: 'lightning',
      }];
    case 'small-heal':
      return [{
        type: 'gift',
        userId: `sim-gift-${faction}`,
        username: targetName,
        giftId: 'heal',
        giftName: 'Hồi máu',
        coins: 5,
        factionHint: faction,
        variantHint: 'heal',
      }];
    case 'medium-super':
      return [{
        type: 'gift',
        userId: `sim-super-${faction}`,
        username: `Siêu Sao ${factionLabel}`,
        giftId: 'super_aura',
        giftName: 'Super Form Aura',
        coins: 50,
        factionHint: faction,
      }];
    case 'large-beam':
      return [{
        type: 'gift',
        userId: `sim-ult-${faction}`,
        username: `Đại Gia ${factionLabel}`,
        giftId: 'energy_beam',
        giftName: 'Tia Năng Lượng',
        coins: 300,
        factionHint: faction,
        variantHint: 'energy_beam',
      }];
    case 'large-meteor':
      return [{
        type: 'gift',
        userId: `sim-ult-${faction}`,
        username: `Đại Gia ${factionLabel}`,
        giftId: 'meteor',
        giftName: 'Thiên Thạch',
        coins: 500,
        factionHint: faction,
        variantHint: 'meteor',
      }];
    case 'beam-clash':
      return [
        {
          type: 'gift',
          userId: 'sim-clash-blue',
          username: 'Đại Gia Xanh',
          giftId: 'energy_beam',
          giftName: 'Tia Năng Lượng',
          coins: 300,
          factionHint: 'blue',
          variantHint: 'energy_beam',
        },
        {
          type: 'gift',
          userId: 'sim-clash-red',
          username: 'Đại Gia Đỏ',
          giftId: 'energy_beam',
          giftName: 'Tia Năng Lượng',
          coins: 300,
          factionHint: 'red',
          variantHint: 'energy_beam',
        },
      ];
    default:
      return [];
  }
}

/**
 * Binds the `?mode=live&test=1` simulator buttons to the live interaction queue.
 */
export function bindSimulatorControls(liveRoot: HTMLElement, callbacks: SimulatorCallbacks): void {
  let simFaction: LiveFaction = 'blue';
  const factionButtons = liveRoot.querySelectorAll<HTMLButtonElement>('[data-sim-faction]');

  const updateFactionButtons = (): void => {
    for (const btn of factionButtons) {
      const active = btn.dataset.simFaction === simFaction;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  };

  for (const btn of factionButtons) {
    btn.addEventListener('click', () => {
      callbacks.onUnlockAudio();
      const target = btn.dataset.simFaction;
      if (target === 'blue' || target === 'red') {
        simFaction = target;
        updateFactionButtons();
      }
    });
  }

  const muteBtn = liveRoot.querySelector<HTMLButtonElement>('[data-sim-action="toggle-mute"]');
  const actionButtons = liveRoot.querySelectorAll<HTMLButtonElement>('[data-sim-action]');

  for (const btn of actionButtons) {
    btn.addEventListener('click', () => {
      callbacks.onUnlockAudio();
      const action = btn.dataset.simAction;
      if (!action) return;

      if (action === 'toggle-mute') {
        const muted = callbacks.onToggleMute();
        if (muteBtn) {
          muteBtn.textContent = muted ? 'Âm thanh: Tắt' : 'Âm thanh: Bật';
          muteBtn.setAttribute('aria-pressed', String(muted));
        }
        return;
      }

      for (const event of buildSimulatedEvents(action, simFaction)) {
        callbacks.onEvent(event);
      }
    });
  }
}
