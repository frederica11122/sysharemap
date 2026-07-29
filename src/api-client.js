function apiError(message, status = 0) {
  const error = new Error(message || '请求失败');
  error.status = status;
  return error;
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    cache: 'no-store',
  });
  let data = null;
  try { data = await response.json(); } catch { /* non-json response */ }
  if (!response.ok) throw apiError(data?.error || `请求失败（${response.status}）`, response.status);
  return data;
}

export const RoomApi = {
  create({ name, subtitle, theme, profile }) {
    return request('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name, subtitle, theme, profile }),
    });
  },

  inviteInfo(code) {
    return request(`/api/invites/${encodeURIComponent(String(code || '').trim().toUpperCase())}`);
  },

  join({ code, profile }) {
    return request('/api/join', {
      method: 'POST',
      body: JSON.stringify({ code, profile }),
    });
  },

  room(membership) {
    const query = new URLSearchParams(membership).toString();
    return request(`/api/room?${query}`);
  },

  rotateInvite(membership) {
    return request('/api/invite/rotate', {
      method: 'POST',
      body: JSON.stringify(membership),
    });
  },

  leave(membership) {
    return request('/api/leave', {
      method: 'POST',
      body: JSON.stringify(membership),
    });
  },
};
