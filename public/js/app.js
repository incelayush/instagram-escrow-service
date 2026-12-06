import {
  apiFetch,
  esc,
  fmtDate,
  fmtUsd,
  getToken,
  renderStars,
  setToken,
  showToast,
  store
} from './api.js';
import { renderHome } from './views/home.js';
import { renderAdminLogin, renderLogin, renderSignup } from './views/auth.js';
import { renderSearch } from './views/search.js';
import { renderMyProfile, renderPublicProfile } from './views/profile.js';
import { renderMessages } from './views/messages.js';
import { renderDealRoom, renderDealsList } from './views/deals.js';
import { renderTransferPage } from './views/transfer.js';
import { renderAdmin } from './views/admin.js';

let ws = null;
let activeViewWsHandler = null;

function connectWebSocket() {
  if (ws) {
    ws.close();
    ws = null;
  }
  const token = getToken();
  if (!token) return;

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);

  ws.onmessage = (evt) => {
    try {
      const { event, data } = JSON.parse(evt.data);
      if (event === 'notification') {
        store.notifications.unshift(data);
        store.unreadCount += 1;
        renderNotificationDropdown();
        showToast(data.title, data.body, () => {
          if (data.actionUrl) navigate(data.actionUrl);
        });
      } else if (event === 'wallet_updated' && store.user) {
        store.user.balanceUsd = Number(data.balanceUsd);
        updateNavChrome();
      }
      if (activeViewWsHandler) {
        activeViewWsHandler(event, data);
      }
    } catch {
      // ignore malformed ws frame
    }
  };

  ws.onclose = () => {
    if (getToken()) {
      setTimeout(connectWebSocket, 3000);
    }
  };
}

function updateNavChrome() {
  document.getElementById('nav-brand-name').textContent = store.brandName;
  document.getElementById('nav-brand-mark').textContent = (store.brandName || 'T')[0].toUpperCase();
  document.getElementById('footer-brand-name').textContent = store.brandName;
  document.getElementById('footer-tagline').textContent = ` — ${store.footerTagline}`;
  document.title = `${store.brandName} — Social Media Account Escrow`;

  const loggedIn = Boolean(store.user);
  const isAdmin = store.user?.role === 'admin';

  document.querySelectorAll('.auth-only').forEach((el) => el.classList.toggle('hidden', !loggedIn));
  document.querySelectorAll('.guest-only').forEach((el) => el.classList.toggle('hidden', loggedIn));
  document.querySelectorAll('.admin-only').forEach((el) => el.classList.toggle('hidden', !isAdmin));

  if (loggedIn) {
    document.getElementById('nav-username').textContent = store.user.username
      ? `@${store.user.username}`
      : store.user.displayName;
    document.getElementById('nav-balance').textContent = fmtUsd(store.user.balanceUsd || 0);
  }
}

async function refreshNotifications() {
  if (!store.user) return;
  const data = await apiFetch('/api/notifications');
  store.notifications = data.notifications;
  store.unreadCount = data.unreadCount;
  renderNotificationDropdown();
}

function renderNotificationDropdown() {
  const badge = document.getElementById('notif-badge');
  const list = document.getElementById('notif-list');
  if (!badge || !list) return;

  badge.textContent = String(store.unreadCount);
  badge.classList.toggle('hidden', store.unreadCount === 0);

  if (store.notifications.length === 0) {
    list.innerHTML = `<div style="padding:16px;text-align:center;" class="muted">No notifications yet.</div>`;
    return;
  }

  list.innerHTML = store.notifications
    .map(
      (n) => `
    <div class="notif-row ${n.isRead ? '' : 'unread'}" data-nid="${n.id}" data-url="${esc(n.actionUrl || '')}">
      <div class="notif-title">${esc(n.title)}</div>
      <div class="notif-body">${esc(n.body)}</div>
      <div class="notif-time">${fmtDate(n.createdAt)}</div>
    </div>
  `
    )
    .join('');

  list.querySelectorAll('.notif-row').forEach((row) => {
    row.addEventListener('click', async () => {
      const nid = Number(row.dataset.nid);
      const url = row.dataset.url;
      document.getElementById('notif-dropdown').classList.add('hidden');
      await apiFetch(`/api/notifications/${nid}/read`, { method: 'POST' }).catch(() => {});
      await refreshNotifications();
      if (url) navigate(url);
    });
  });
}

async function onAuthSuccess(user) {
  store.user = user;
  updateNavChrome();
  connectWebSocket();
  await refreshNotifications();
}

async function navigate(path, push = true) {
  const url = new URL(path, window.location.origin);
  if (push && window.location.pathname + window.location.search !== url.pathname + url.search) {
    window.history.pushState({}, '', url.pathname + url.search);
  }

  activeViewWsHandler = null;
  document.getElementById('nav-links')?.classList.remove('mobile-open');
  document.getElementById('mobile-menu-btn')?.setAttribute('aria-expanded', 'false');
  const main = document.getElementById('main-content');
  const pathname = url.pathname;

  document.querySelectorAll('.nav-item').forEach((a) => {
    const target = a.getAttribute('data-link');
    a.classList.toggle('active', target === pathname || (target !== '/' && pathname.startsWith(target)));
  });

  const nextParam = encodeURIComponent(url.pathname + url.search);

  try {
    if (pathname === '/' || pathname === '') {
      await renderHome(main, navigate);
    } else if (pathname === '/login' || pathname === '/auth') {
      await renderLogin(main, navigate, onAuthSuccess, url.searchParams);
    } else if (pathname === '/signup') {
      await renderSignup(main, navigate, onAuthSuccess, url.searchParams);
    } else if (pathname === '/admin-login') {
      await renderAdminLogin(main, navigate, onAuthSuccess);
    } else if (pathname === '/search') {
      await renderSearch(main, navigate);
    } else if (pathname === '/profile') {
      if (!store.user) return navigate(`/login?next=${nextParam}`);
      await renderMyProfile(main, navigate, async (u) => {
        store.user = u;
        updateNavChrome();
      });
    } else if (pathname.startsWith('/u/')) {
      const username = decodeURIComponent(pathname.slice(3));
      await renderPublicProfile(main, username, navigate);
    } else if (pathname === '/messages') {
      if (!store.user) return navigate(`/login?next=${nextParam}`);
      activeViewWsHandler = await renderMessages(main, navigate, url.searchParams);
    } else if (pathname === '/deals') {
      if (!store.user) return navigate(`/login?next=${nextParam}`);
      await renderDealsList(main, navigate);
    } else if (pathname.startsWith('/deals/')) {
      if (!store.user) return navigate(`/login?next=${nextParam}`);
      const dealId = Number(pathname.split('/')[2]);
      activeViewWsHandler = await renderDealRoom(main, dealId, navigate);
    } else if (pathname.startsWith('/transfer/')) {
      if (!store.user) return navigate(`/login?next=${nextParam}`);
      const dealId = Number(pathname.split('/')[2]);
      activeViewWsHandler = await renderTransferPage(main, dealId, navigate);
    } else if (pathname === '/admin') {
      await renderAdmin(main, navigate, url.searchParams);
    } else {
      await renderHome(main, navigate);
    }
  } catch (err) {
    main.innerHTML = `
      <div class="container page-wrap" style="max-width:600px;">
        <div class="alert alert-danger">${esc(err.message)}</div>
        <a href="/" data-link="/" class="btn btn-primary">Return Home</a>
      </div>
    `;
  }
}

function setupGlobalEvents() {
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (link) {
      e.preventDefault();
      navigate(link.getAttribute('data-link'));
    }

    const notifWrap = document.getElementById('notif-wrap');
    if (notifWrap && !notifWrap.contains(e.target)) {
      document.getElementById('notif-dropdown')?.classList.add('hidden');
    }

    const searchWrap = document.querySelector('.nav-search-wrap');
    if (searchWrap && !searchWrap.contains(e.target)) {
      document.getElementById('global-search-results')?.classList.add('hidden');
    }
  });

  window.addEventListener('popstate', () => {
    navigate(window.location.pathname + window.location.search, false);
  });

  document.getElementById('notif-bell-btn').addEventListener('click', () => {
    document.getElementById('notif-dropdown').classList.toggle('hidden');
  });

  const mobileMenuBtn = document.getElementById('mobile-menu-btn');
  const navLinksEl = document.getElementById('nav-links');
  if (mobileMenuBtn && navLinksEl) {
    mobileMenuBtn.addEventListener('click', () => {
      const open = navLinksEl.classList.toggle('mobile-open');
      mobileMenuBtn.setAttribute('aria-expanded', String(open));
    });
  }

  document.getElementById('mark-all-read-btn').addEventListener('click', async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    await refreshNotifications();
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    setToken('');
    store.user = null;
    store.notifications = [];
    store.unreadCount = 0;
    if (ws) ws.close();
    updateNavChrome();
    navigate('/');
    showToast('Signed out');
  });

  // Global @username live search bar in navbar
  const searchInput = document.getElementById('global-user-search');
  const dropdown = document.getElementById('global-search-results');
  let searchTimer = null;

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (!q) {
      dropdown.classList.add('hidden');
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        const { users } = await apiFetch(`/api/users/search?q=${encodeURIComponent(q)}`);
        if (users.length === 0) {
          dropdown.innerHTML = `<div style="padding:12px;font-size:.86rem;" class="muted">No @username matching "${esc(q)}"</div>`;
        } else {
          dropdown.innerHTML = users
            .map(
              (u) => `
            <div class="search-item" data-username="${esc(u.username)}">
              <div>
                <strong>@${esc(u.username)}</strong>
                <div class="muted" style="font-size:.78rem;">${esc(u.displayName)} &middot; Sold ${u.stats.accountsSold} &middot; Bought ${u.stats.accountsBought}</div>
              </div>
              <div style="text-align:right;font-size:.8rem;">
                <span class="stars">${renderStars(u.stats.averageRating)}</span>
                <div class="muted">${fmtUsd(u.stats.totalEarnedUsd)} earned</div>
              </div>
            </div>
          `
            )
            .join('');
          dropdown.querySelectorAll('.search-item').forEach((item) => {
            item.addEventListener('click', () => {
              dropdown.classList.add('hidden');
              searchInput.value = '';
              navigate(`/u/${item.dataset.username}`);
            });
          });
        }
        dropdown.classList.remove('hidden');
      } catch {
        dropdown.classList.add('hidden');
      }
    }, 180);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dropdown.classList.add('hidden');
      navigate('/search');
    }
  });
}

async function bootstrap() {
  setupGlobalEvents();

  const authCfg = await apiFetch('/api/auth/config');
  store.brandName = authCfg.brandName || 'Transferly';
  store.supportedPlatforms = authCfg.supportedPlatforms || store.supportedPlatforms;
  store.footerTagline = authCfg.footerTagline || store.footerTagline;

  if (getToken()) {
    try {
      const { user } = await apiFetch('/api/auth/me');
      await onAuthSuccess(user);
    } catch {
      setToken('');
      store.user = null;
    }
  }

  updateNavChrome();
  await navigate(window.location.pathname + window.location.search, false);
}

bootstrap();
