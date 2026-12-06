import type {ChatPartnerInfo, DirectMessage} from '../types';
import {auth} from './firebase';

export type ChatWsEvent =
  | {type: 'auth:ok'; uid: string}
  | {type: 'message:new'; message: DirectMessage; sender: ChatPartnerInfo}
  | {type: 'messages:read'; threadId: string; readerUid: string}
  | {type: 'typing'; fromUid: string}
  | {type: 'reconnected'};

type ChatListener = (event: ChatWsEvent) => void;

class ChatSocketClient {
  private ws: WebSocket | null = null;
  private activeUid: string | null = null;
  private listeners = new Set<ChatListener>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private hasConnectedOnce = false;
  private isAuthed = false;
  private lastTypingSentAt = 0;

  subscribe(listener: ChatListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: ChatWsEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.isAuthed);
  }

  connect(uid: string) {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (this.activeUid === uid && this.ws && this.ws.readyState <= WebSocket.OPEN) {
      return;
    }
    this.disconnect();
    this.activeUid = uid;
    this.attempt = 0;
    this.hasConnectedOnce = false;
    this.openSocket();
  }

  disconnect() {
    this.activeUid = null;
    this.isAuthed = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
  }

  sendTyping(partnerUid: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isAuthed) return;
    const now = Date.now();
    if (now - this.lastTypingSentAt < 1800) return;
    this.lastTypingSentAt = now;
    try {
      this.ws.send(JSON.stringify({type: 'typing', partnerUid}));
    } catch {
      // Ignore transient send failure
    }
  }

  private wsCapability: boolean | null = null;
  private capabilityChecked = false;

  private async checkWsSupported(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (window.location.hostname.endsWith('.vercel.app')) {
      this.wsCapability = false;
      this.capabilityChecked = true;
      return false;
    }
    if (this.capabilityChecked) {
      return Boolean(this.wsCapability);
    }
    try {
      const res = await fetch('/api/health', {cache: 'no-store'});
      if (res.ok) {
        const data = (await res.json()) as {ws?: boolean};
        this.wsCapability = data.ws !== false;
        this.capabilityChecked = true;
        return Boolean(this.wsCapability);
      }
    } catch {
      // Ignore probe error
    }
    this.wsCapability = true;
    this.capabilityChecked = true;
    return true;
  }

  private openSocket() {
    const uid = this.activeUid;
    if (!uid) return;

    void this.checkWsSupported().then((supported) => {
      if (!supported || this.activeUid !== uid) return;
      if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      let sock: WebSocket;
      try {
        sock = new WebSocket(wsUrl);
      } catch {
        this.scheduleReconnect();
        return;
      }
      this.ws = sock;

      sock.onopen = async () => {
        if (this.ws !== sock || this.activeUid !== uid) return;
        const wasReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.attempt = 0;

        if (auth.currentUser && auth.currentUser.uid === uid) {
          try {
            const token = await auth.currentUser.getIdToken();
            if (sock.readyState === WebSocket.OPEN) {
              sock.send(JSON.stringify({type: 'auth', token}));
            }
          } catch {
            // Ignore token retrieval failure
          }
        }

        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (sock.readyState === WebSocket.OPEN) {
            try {
              sock.send(JSON.stringify({type: 'ping'}));
            } catch {
              // Ignore
            }
          }
        }, 25000);

        if (wasReconnect) {
          this.emit({type: 'reconnected'});
        }
      };

      sock.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as ChatWsEvent & {type?: string};
          if (data.type === 'auth:ok') {
            this.isAuthed = true;
            this.emit(data as ChatWsEvent);
          } else if (
            data.type === 'message:new' ||
            data.type === 'messages:read' ||
            data.type === 'typing'
          ) {
            this.emit(data as ChatWsEvent);
          }
        } catch {
          // Ignore malformed messages
        }
      };

      sock.onclose = () => {
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        if (this.ws === sock) {
          this.ws = null;
          this.isAuthed = false;
        }
        if (this.activeUid === uid && this.hasConnectedOnce) {
          this.scheduleReconnect();
        }
      };

      sock.onerror = () => {
        // Close event handles cleanup
      };
    });
  }

  private scheduleReconnect() {
    if (!this.activeUid || this.reconnectTimer) return;
    // Cap backoff at 30s; serverless platforms without WebSocket support won't hammer retries
    const delayMs = Math.min(30000, 1200 * Math.pow(2, this.attempt));
    this.attempt = Math.min(this.attempt + 1, 5);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }
}

export const chatClient = new ChatSocketClient();
