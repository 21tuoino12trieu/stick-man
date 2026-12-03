import type { StageId } from '../render/stages';
import type { TikTokLiveEvent } from './interactions';
import type { SkinId } from './skins';
import type { WeaponId } from './weapons';

export type AdminCommand =
  | { type: 'set_stage'; stage: StageId }
  | { type: 'next_stage' }
  | { type: 'set_skin'; faction: 'blue' | 'red'; skin: SkinId }
  | { type: 'set_weapon'; faction: 'blue' | 'red'; weapon: WeaponId }
  | { type: 'next_weapons' }
  | { type: 'reset_match' }
  | { type: 'toggle_mute' }
  | { type: 'set_auto_climax'; enabled: boolean };

export interface LiveBridgeHandlers {
  onEvent: (event: TikTokLiveEvent) => void;
  onCommand: (command: AdminCommand) => void;
}

export interface LiveBridgeConnection {
  dispose: () => void;
}

/**
 * Resolves the WebSocket URL for the Node.js TikTok LIVE bridge.
 * Returns null in standalone Vite/test sessions unless explicitly opted in
 * via `?bridge=1` (or `?bridge=ws://...`) or when served directly from the
 * bridge server itself (default port 3001).
 */
export function resolveBridgeUrl(
  search: string,
  loc: Pick<Location, 'protocol' | 'host' | 'port'>,
): string | null {
  const params = new URLSearchParams(search);
  const explicit = params.get('bridge');
  if (explicit === '0' || explicit === 'false') {
    return null;
  }
  if (explicit && explicit !== '1' && explicit !== 'true') {
    const normalized = explicit.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return normalized.endsWith('/ws') ? normalized : `${normalized.replace(/\/+$/, '')}/ws`;
  }
  if (explicit === '1' || explicit === 'true') {
    return 'ws://127.0.0.1:3001/ws';
  }
  if (loc.port === '3001') {
    const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${loc.host}/ws`;
  }
  return null;
}

export function connectLiveBridge(
  url: string,
  handlers: LiveBridgeHandlers,
): LiveBridgeConnection {
  let disposed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = (): void => {
    if (disposed) return;
    try {
      socket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }

    socket.onmessage = ev => {
      if (disposed || typeof ev.data !== 'string') return;
      try {
        const payload = JSON.parse(ev.data) as {
          type?: string;
          event?: TikTokLiveEvent;
          command?: AdminCommand;
        };
        if (payload.type === 'tiktok_event' && payload.event) {
          handlers.onEvent(payload.event);
        } else if (payload.type === 'admin_command' && payload.command) {
          handlers.onCommand(payload.command);
        }
      } catch {
        // Ignore malformed messages from bridge
      }
    };

    socket.onclose = () => {
      socket = null;
      if (!disposed) scheduleReconnect();
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  const scheduleReconnect = (): void => {
    if (disposed || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 2500);
  };

  connect();

  return {
    dispose() {
      disposed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket) {
        socket.onclose = null;
        socket.close();
        socket = null;
      }
    },
  };
}
