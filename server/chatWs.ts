import type {SupabaseClient} from '@supabase/supabase-js';
import type {Server as HttpServer} from 'http';
import {WebSocket, WebSocketServer} from 'ws';
import {verifyServerCookieHeader} from './authSocialDb.ts';

interface AuthedSocket extends WebSocket {
  uid?: string;
  isAlive?: boolean;
}

const userSockets = new Map<string, Set<AuthedSocket>>();

function registerSocket(ws: AuthedSocket, uid: string): void {
  if (ws.uid && ws.uid !== uid) {
    userSockets.get(ws.uid)?.delete(ws);
  }
  ws.uid = uid;
  let set = userSockets.get(uid);
  if (!set) {
    set = new Set();
    userSockets.set(uid, set);
  }
  set.add(ws);
}

function unregisterSocket(ws: AuthedSocket): void {
  if (!ws.uid) return;
  const set = userSockets.get(ws.uid);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      userSockets.delete(ws.uid);
    }
  }
}

export function broadcastChatEventToUser(uid: string, event: unknown): void {
  const set = userSockets.get(uid);
  if (!set || set.size === 0) return;
  const raw = JSON.stringify(event);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(raw);
      } catch {
        // Ignore transient write failure
      }
    }
  }
}

export function attachChatWebSocketServer(
  httpServer: HttpServer,
  firebaseApiKey: string,
  getSupabaseAdmin: () => SupabaseClient | null
): void {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 32 * 1024,
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as AuthedSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      try {
        sock.ping();
      } catch {
        // Ignore ping errors
      }
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  wss.on('connection', async (rawWs, req) => {
    const ws = rawWs as AuthedSocket;
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // Authenticate automatically via HttpOnly session cookie if present
    const cookieUid = await verifyServerCookieHeader(req.headers.cookie, getSupabaseAdmin).catch(
      () => null
    );
    if (cookieUid) {
      registerSocket(ws, cookieUid);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({type: 'auth:ok', uid: cookieUid}));
      }
    }

    ws.on('message', async (rawData) => {
      try {
        const parsed = JSON.parse(String(rawData)) as {
          type?: unknown;
          token?: unknown;
          partnerUid?: unknown;
        };

        if (parsed.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({type: 'pong'}));
          }
          return;
        }

        if (parsed.type === 'auth' && typeof parsed.token === 'string' && parsed.token.trim()) {
          const lookupRes = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
              firebaseApiKey
            )}`,
            {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({idToken: parsed.token.trim()}),
            }
          );
          const data = (await lookupRes.json()) as {
            users?: Array<{localId?: string; disabled?: boolean}>;
          };
          const fbUser = data.users?.[0];
          if (
            lookupRes.ok &&
            fbUser &&
            !fbUser.disabled &&
            fbUser.localId &&
            /^[a-zA-Z0-9_-]{1,128}$/.test(fbUser.localId)
          ) {
            registerSocket(ws, fbUser.localId);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({type: 'auth:ok', uid: fbUser.localId}));
            }
          }
          return;
        }

        if (
          parsed.type === 'typing' &&
          ws.uid &&
          typeof parsed.partnerUid === 'string' &&
          /^[a-zA-Z0-9_-]{1,128}$/.test(parsed.partnerUid)
        ) {
          broadcastChatEventToUser(parsed.partnerUid, {
            type: 'typing',
            fromUid: ws.uid,
          });
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      unregisterSocket(ws);
    });

    ws.on('error', () => {
      unregisterSocket(ws);
    });
  });
}
