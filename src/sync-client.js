export class SyncClient {
  constructor({ onEvent, onStatus } = {}) {
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.eventSource = null;
    this.roomId = null;
    this.clientId = `client-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`;
    this.available = false;
  }

  async connect(roomId) {
    this.disconnect();
    this.roomId = roomId;
    try {
      const response = await fetch(`/api/state?roomId=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`sync state ${response.status}`);
      const snapshot = await response.json();
      this.available = true;
      this.onStatus({ online: true, mode: 'server' });
      this.onEvent({ type: 'snapshot', payload: snapshot });
      this.eventSource = new EventSource(`/api/events?roomId=${encodeURIComponent(roomId)}&clientId=${encodeURIComponent(this.clientId)}`);
      this.eventSource.onmessage = (event) => {
        try { this.onEvent(JSON.parse(event.data)); } catch { /* ignore malformed demo event */ }
      };
      this.eventSource.onerror = () => {
        this.onStatus({ online: false, mode: 'reconnecting' });
      };
      this.eventSource.onopen = () => this.onStatus({ online: true, mode: 'server' });
    } catch {
      this.available = false;
      this.onStatus({ online: false, mode: 'local' });
    }
  }

  async publish(type, payload) {
    if (!this.available || !this.roomId) return false;
    try {
      const response = await fetch('/api/event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roomId: this.roomId, clientId: this.clientId, type, payload }),
      });
      return response.ok;
    } catch {
      this.onStatus({ online: false, mode: 'local' });
      return false;
    }
  }

  disconnect() {
    this.eventSource?.close();
    this.eventSource = null;
  }
}
