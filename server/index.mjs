import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ControlEvent, TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';
import {
  createLikeAggregator,
  normalizeChatEvent,
  normalizeGiftEvent,
  normalizeLikeEvent,
} from './event-normalizer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.PORT || 3001);
const MAX_RECONNECT_ATTEMPTS = 5;
const MAX_RECENT_LOGS = 60;

const app = express();
app.use(express.json({ limit: '64kb' }));

// Allow Vite dev server (5173) and nip.io domains to call REST APIs cleanly
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const bridgeState = {
  status: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'error'
  username: '',
  viewerCount: 0,
  lastError: '',
  connectedClients: 0,
  totalEvents: 0,
  recentLogs: [],
};

let tiktokConn = null;
let manualDisconnect = false;
let reconnectAttempts = 0;
let reconnectTimer = null;

function pushLog(kind, summary) {
  const entry = {
    time: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
    kind,
    summary,
  };
  bridgeState.recentLogs.unshift(entry);
  if (bridgeState.recentLogs.length > MAX_RECENT_LOGS) {
    bridgeState.recentLogs.length = MAX_RECENT_LOGS;
  }
  broadcast({ type: 'log', entry });
}

function broadcast(payload) {
  const serialized = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(serialized);
    }
  }
}

function broadcastStatus() {
  bridgeState.connectedClients = wss.clients.size;
  broadcast({ type: 'bridge_status', status: getPublicStatus() });
}

function getPublicStatus() {
  return {
    status: bridgeState.status,
    username: bridgeState.username,
    viewerCount: bridgeState.viewerCount,
    lastError: bridgeState.lastError,
    connectedClients: wss.clients.size,
    totalEvents: bridgeState.totalEvents,
    recentLogs: bridgeState.recentLogs.slice(0, 25),
  };
}

function emitTikTokEvent(event) {
  if (!event) return;
  bridgeState.totalEvents++;
  broadcast({ type: 'tiktok_event', event });

  if (event.type === 'comment') {
    pushLog('comment', `${event.username}: "${event.text}"`);
  } else if (event.type === 'like') {
    pushLog('like', `${event.username} thả +${event.count} tim`);
  } else if (event.type === 'gift') {
    pushLog('gift', `${event.username} tặng ${event.giftName} (${event.coins} xu)`);
  }
}

const likeAggregator = createLikeAggregator(emitTikTokEvent, 350);

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

async function disconnectTikTok(isManual = true) {
  manualDisconnect = isManual;
  clearReconnectTimer();
  likeAggregator.flush();
  if (tiktokConn) {
    try {
      await tiktokConn.disconnect();
    } catch {
      // Ignore disconnect errors on already-closed sockets
    }
    tiktokConn = null;
  }
  bridgeState.status = 'disconnected';
  bridgeState.viewerCount = 0;
  if (isManual) {
    bridgeState.lastError = '';
    pushLog('system', 'Đã ngắt kết nối TikTok LIVE.');
  }
  broadcastStatus();
}

function scheduleReconnect(username) {
  if (manualDisconnect || !username) return;
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    bridgeState.status = 'error';
    bridgeState.lastError = 'Mất kết nối quá nhiều lần. Vui lòng kiểm tra phiên LIVE và kết nối lại.';
    pushLog('error', bridgeState.lastError);
    broadcastStatus();
    return;
  }
  reconnectAttempts++;
  const delayMs = Math.min(15000, 2000 * reconnectAttempts);
  pushLog('system', `Đang thử kết nối lại @${username} sau ${Math.round(delayMs / 1000)}s (lần ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
  clearReconnectTimer();
  reconnectTimer = setTimeout(() => {
    void connectTikTok(username, true);
  }, delayMs);
}

async function connectTikTok(rawUsername, isRetry = false) {
  const cleanUsername = String(rawUsername || '')
    .trim()
    .replace(/^@+/, '');
  if (!cleanUsername) {
    throw new Error('Vui lòng nhập TikTok @username hợp lệ.');
  }

  if (!isRetry) {
    reconnectAttempts = 0;
  }
  await disconnectTikTok(false);
  manualDisconnect = false;

  bridgeState.username = cleanUsername;
  bridgeState.status = 'connecting';
  bridgeState.lastError = '';
  broadcastStatus();
  pushLog('system', `Đang kết nối tới TikTok LIVE @${cleanUsername}...`);

  const conn = new TikTokLiveConnection(cleanUsername, {
    processInitialData: false,
    enableExtendedGiftInfo: true,
  });
  tiktokConn = conn;

  conn.on(WebcastEvent.CHAT, data => {
    const ev = normalizeChatEvent(data);
    if (ev) emitTikTokEvent(ev);
  });

  conn.on(WebcastEvent.LIKE, data => {
    const ev = normalizeLikeEvent(data);
    if (ev) likeAggregator.push(ev);
  });

  conn.on(WebcastEvent.GIFT, data => {
    const ev = normalizeGiftEvent(data);
    if (ev) emitTikTokEvent(ev);
  });

  conn.on(WebcastEvent.ROOM_USER, data => {
    const count = Number(data?.viewerCount ?? 0);
    if (Number.isFinite(count) && count >= 0) {
      bridgeState.viewerCount = count;
      broadcastStatus();
    }
  });

  conn.on(ControlEvent.DISCONNECTED, () => {
    if (tiktokConn !== conn) return;
    bridgeState.status = 'disconnected';
    broadcastStatus();
    if (!manualDisconnect) {
      pushLog('error', `Mất kết nối với @${cleanUsername}.`);
      scheduleReconnect(cleanUsername);
    }
  });

  conn.on(ControlEvent.ERROR, err => {
    if (tiktokConn !== conn) return;
    const msg = err?.message || String(err || 'Lỗi kết nối TikTok LIVE');
    bridgeState.lastError = msg;
    pushLog('error', `Lỗi TikTok: ${msg}`);
    broadcastStatus();
  });

  try {
    const state = await conn.connect();
    if (tiktokConn !== conn) return;
    reconnectAttempts = 0;
    bridgeState.status = 'connected';
    bridgeState.lastError = '';
    pushLog('system', `Đã kết nối thành công @${cleanUsername} (Room ${state?.roomId ?? 'LIVE'})!`);
    broadcastStatus();
  } catch (err) {
    if (tiktokConn !== conn) return;
    const rawMsg = err?.message || String(err);
    bridgeState.status = 'error';
    bridgeState.lastError = rawMsg.includes('LIVE')
      ? rawMsg
      : `Không thể kết nối @${cleanUsername}: ${rawMsg}`;
    pushLog('error', bridgeState.lastError);
    broadcastStatus();
    throw err;
  }
}

wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'bridge_status', status: getPublicStatus() }));
  broadcastStatus();

  ws.on('close', () => {
    broadcastStatus();
  });
});

// REST API
app.get('/api/status', (_req, res) => {
  res.json(getPublicStatus());
});

app.post('/api/connect', async (req, res) => {
  try {
    await connectTikTok(req.body?.username);
    res.json({ ok: true, status: getPublicStatus() });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: bridgeState.lastError || err?.message || 'Kết nối thất bại',
      status: getPublicStatus(),
    });
  }
});

app.post('/api/disconnect', async (_req, res) => {
  await disconnectTikTok(true);
  res.json({ ok: true, status: getPublicStatus() });
});

app.post('/api/simulate', (req, res) => {
  const events = Array.isArray(req.body?.events)
    ? req.body.events
    : req.body?.event
      ? [req.body.event]
      : [];

  if (events.length === 0) {
    res.status(400).json({ ok: false, error: 'Thiếu dữ liệu sự kiện giả lập.' });
    return;
  }

  for (const ev of events) {
    emitTikTokEvent(ev);
  }
  res.json({ ok: true, count: events.length });
});

app.post('/api/command', (req, res) => {
  const command = req.body?.command;
  if (!command || typeof command.type !== 'string') {
    res.status(400).json({ ok: false, error: 'Lệnh điều khiển không hợp lệ.' });
    return;
  }
  broadcast({ type: 'admin_command', command });
  pushLog('admin', `Lệnh Admin: ${command.type}${command.stage ? ` (${command.stage})` : ''}`);
  res.json({ ok: true });
});

// Admin Panel & Production Game Static Serving
app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});
app.use('/admin-assets', express.static(PUBLIC_DIR));
app.use(express.static(DIST_DIR));

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('======================================================');
  console.log('  Stickman Battle 2D — TikTok LIVE Bridge Server');
  console.log('======================================================');
  console.log(`  Admin Panel : http://127.0.0.1:${PORT}/admin`);
  console.log(`  Game (Web)  : http://127.0.0.1:${PORT}/?mode=live`);
  console.log(`  TikTok LIVE : http://127.0.0.1.nip.io:${PORT}/?mode=live`);
  console.log('======================================================');
  console.log('');
});

process.on('SIGINT', async () => {
  likeAggregator.dispose();
  await disconnectTikTok(true);
  server.close(() => process.exit(0));
});
