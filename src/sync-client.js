export class SyncClient {
  constructor({ onEvent, onStatus } = {}) {
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.eventSource = null;
    this.membership = null;
    this.clientId = `client-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`;
    this.available = false;
  }

  async connect(membership) {
    this.disconnect();
    this.membership = membership;
    if (!membership?.roomId || !membership?.memberId || !membership?.token) {
      this.onStatus({ online: false, mode: 'unauthorized' });
      return false;
    }
    const query = new URLSearchParams({ ...membership, clientId: this.clientId }).toString();
    try {
      const response = await fetch(`/api/state?${query}`, { cache: 'no-store' });
      const snapshot = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(snapshot.error || `sync state ${response.status}`);
      this.available = true;
      this.onStatus({ online: true, mode: 'server' });
      this.onEvent({ type: 'snapshot', payload: snapshot });
      this.eventSource = new EventSource(`/api/events?${query}`);
      this.eventSource.onmessage = (event) => {
        try { this.onEvent(JSON.parse(event.data)); } catch { /* ignore malformed event */ }
      };
      this.eventSource.onerror = () => this.onStatus({ online: false, mode: 'reconnecting' });
      this.eventSource.onopen = () => this.onStatus({ online: true, mode: 'server' });
      return true;
    } catch (error) {
      this.available = false;
      this.onStatus({ online: false, mode: 'offline', error });
      return false;
    }
  }

  async publish(type, payload) {
    if (!this.available || !this.membership) return false;
    try {
      const response = await fetch('/api/event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...this.membership, clientId: this.clientId, type, payload }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `event ${response.status}`);
      }
      return true;
    } catch (error) {
      this.onStatus({ online: false, mode: 'offline', error });
      return false;
    }
  }

  disconnect() {
    this.eventSource?.close();
    this.eventSource = null;
    this.available = false;
  }
}
