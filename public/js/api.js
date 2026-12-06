const TOKEN_KEY = 'hv_token';

export const store = {
  user: null,
  brandName: 'Transferly',
  supportedPlatforms:
    'Instagram, TikTok, YouTube, X (Twitter), Facebook, Snapchat, Telegram, Twitch, Discord, Other',
  footerTagline: 'Middleman-Protected Social Media Escrow stored locally on your device.',
  unreadCount: 0,
  notifications: []
};

export function getPlatformsList() {
  return String(store.supportedPlatforms || 'Instagram, TikTok, YouTube, X (Twitter), Other')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiFetch(url, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtUsd(n) {
  return `$${Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function renderStars(rating) {
  const full = Math.round(Number(rating || 0));
  return `${'★'.repeat(Math.max(0, full))}${'☆'.repeat(Math.max(0, 5 - full))}`;
}

export function statusBadge(status) {
  const map = {
    awaiting_payment: ['Awaiting Manual Payment', 'badge-amber'],
    payment_received: ['Payment Received — Seller Transfer', 'badge-blue'],
    credentials_submitted: ['Credentials Submitted — Admin Verifying', 'badge-blue'],
    credentials_released: ['Access Released — Confirm Receipt', 'badge-blue'],
    completed: ['Completed', 'badge-green'],
    disputed: ['Disputed', 'badge-red'],
    cancelled_refunded: ['Cancelled / Refunded in Chat', 'badge-slate']
  };
  const [label, cls] = map[status] || [status, 'badge-slate'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

export function showToast(title, body = '', onClick = null) {
  const root = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<div style="font-weight:700;margin-bottom:2px;">${esc(title)}</div>${
    body ? `<div style="opacity:.88;font-size:.82rem;">${esc(body)}</div>` : ''
  }`;
  if (onClick) {
    el.addEventListener('click', () => {
      onClick();
      el.remove();
    });
  }
  root.appendChild(el);
  setTimeout(() => el.remove(), 6500);
}

export function openModal(title, bodyHtml, onMount = null) {
  const root = document.getElementById('modal-root');
  root.classList.remove('hidden');
  root.innerHTML = `
    <div class="modal-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">${esc(title)}</h3>
        <button type="button" class="btn btn-outline btn-sm" id="modal-close-btn">Close</button>
      </div>
      <div id="modal-body">${bodyHtml}</div>
    </div>
  `;
  const close = () => {
    root.classList.add('hidden');
    root.innerHTML = '';
  };
  document.getElementById('modal-close-btn').addEventListener('click', close);
  root.onclick = (e) => {
    if (e.target === root) close();
  };
  if (onMount) onMount(close);
  return close;
}
