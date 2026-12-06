import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

/** @type {Map<number, Set<import('ws').WebSocket>>} */
const userSockets = new Map();

/**
 * Attach a WebSocket server for real-time notifications, chat messages, and deal updates.
 */
export function initRealtime(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const token = url.searchParams.get('token');
    if (!token) {
      ws.close(4001, 'Authentication token required');
      return;
    }

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      ws.close(4001, 'Invalid token');
      return;
    }

    const userId = Number(payload.sub);
    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId).add(ws);

    ws.send(JSON.stringify({ event: 'connected', userId }));

    ws.on('close', () => {
      const set = userSockets.get(userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) userSockets.delete(userId);
      }
    });
  });

  return wss;
}

/**
 * Push a live JSON event to all open tabs of the given user IDs.
 */
export function emitToUsers(userIds, event, data) {
  const uniqueIds = [...new Set(userIds.filter((id) => Number.isInteger(Number(id))).map(Number))];
  const message = JSON.stringify({ event, data });
  for (const uid of uniqueIds) {
    const sockets = userSockets.get(uid);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        ws.send(message);
      }
    }
  }
}
