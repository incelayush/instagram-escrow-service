import { apiFetch, esc, fmtUsd, renderStars, showToast, store } from '../api.js';

export async function renderSearch(container, navigate) {
  container.innerHTML = `
    <div class="container page-wrap">
      <div class="page-title-row">
        <div>
          <h2 style="margin-bottom:4px;">Search Traders by @username</h2>
          <p class="muted" style="margin:0;">Find a buyer or seller, inspect their rating, earnings, trade history, and start an escrow deal.</p>
        </div>
      </div>

      <div class="card" style="margin-bottom:22px;">
        <form id="directory-search-form" style="display:flex;gap:10px;flex-wrap:wrap;">
          <input type="search" id="directory-query" class="form-control" style="flex:1;min-width:220px;" placeholder="Enter @username or name (e.g. maya_media, alex_growth, escrow_admin)..." />
          <button type="submit" class="btn btn-primary">Search @username</button>
        </form>
      </div>

      <div id="directory-results" class="grid-3"></div>
    </div>
  `;

  const input = document.getElementById('directory-query');
  const resultsEl = document.getElementById('directory-results');

  async function runSearch(query = '') {
    resultsEl.innerHTML = `<p class="muted">Searching traders...</p>`;
    const { users } = await apiFetch(`/api/users/search?q=${encodeURIComponent(query)}`);
    if (users.length === 0) {
      resultsEl.innerHTML = `<div class="card"><p class="muted" style="margin:0;">No trader found matching "${esc(query)}".</p></div>`;
      return;
    }

    resultsEl.innerHTML = users
      .map(
        (u) => `
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
        <div>
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
            <div class="avatar" style="background:${esc(u.avatarColor)};">${esc((u.username || 'U')[0].toUpperCase())}</div>
            <div>
              <div style="font-weight:700;font-size:1.05rem;">@${esc(u.username)} ${
                u.role === 'admin' ? '<span class="badge badge-blue">Escrow Admin</span>' : ''
              }</div>
              <div class="muted" style="font-size:.85rem;">${esc(u.displayName)}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:.88rem;">
            <span class="stars">${renderStars(u.stats.averageRating)}</span>
            <strong>${u.stats.averageRating || 'New'}</strong>
            <span class="muted">(${u.stats.reviewCount} reviews)</span>
          </div>
          <p class="muted" style="font-size:.86rem;margin:0 0 12px;">${esc(u.bio || 'No bio added yet.')}</p>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;background:var(--ice-bg);padding:10px;border-radius:8px;text-align:center;font-size:.8rem;">
            <div><strong>${fmtUsd(u.stats.totalEarnedUsd)}</strong><div class="muted">Earned</div></div>
            <div><strong>${u.stats.accountsSold}</strong><div class="muted">Sold</div></div>
            <div><strong>${u.stats.accountsBought}</strong><div class="muted">Bought</div></div>
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <a href="/u/${esc(u.username)}" data-link="/u/${esc(u.username)}" class="btn btn-outline btn-sm" style="flex:1;">Profile &amp; History</a>
          <button type="button" class="btn btn-primary btn-sm start-chat-btn" data-username="${esc(u.username)}" style="flex:1;">Message</button>
        </div>
      </div>
    `
      )
      .join('');

    resultsEl.querySelectorAll('.start-chat-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!store.user) {
          navigate(`/login?next=${encodeURIComponent('/u/' + btn.dataset.username)}`);
          return;
        }
        try {
          const { thread } = await apiFetch('/api/messages/direct', {
            method: 'POST',
            body: JSON.stringify({ username: btn.dataset.username })
          });
          navigate(`/messages?thread=${thread.id}`);
        } catch (err) {
          showToast('Cannot open chat', err.message);
        }
      });
    });
  }

  document.getElementById('directory-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(input.value);
  });

  await runSearch('');
}
