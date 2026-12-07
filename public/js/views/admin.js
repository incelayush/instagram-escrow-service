import {
  apiFetch,
  esc,
  fmtDate,
  fmtUsd,
  getPlatformsList,
  getToken,
  openModal,
  renderStars,
  showToast,
  statusBadge,
  store
} from '../api.js';

export async function renderAdmin(container, navigate, queryParams) {
  if (!store.user || store.user.role !== 'admin') {
    container.innerHTML = `
      <div class="container page-wrap" style="max-width:560px;">
        <div class="alert alert-danger">Admin login required (@escrow_admin).</div>
        <a href="/admin-login" data-link="/admin-login" class="btn btn-primary">Go to Admin Login</a>
      </div>
    `;
    return;
  }

  let currentTab = queryParams.get('tab') || 'deals';

  async function renderTabContent() {
    const [overviewRes, dealsRes, withdrawalsRes, usersRes, reviewsRes, authLogsRes] = await Promise.all([
      apiFetch('/api/admin/overview'),
      apiFetch('/api/admin/deals'),
      apiFetch('/api/admin/withdrawals'),
      apiFetch('/api/admin/users'),
      apiFetch('/api/admin/reviews'),
      apiFetch('/api/admin/auth-logs')
    ]);

    const { settings, counts } = overviewRes;
    store.brandName = settings.brand_name || store.brandName;
    store.supportedPlatforms = settings.supported_platforms || store.supportedPlatforms;
    store.footerTagline = settings.footer_tagline || store.footerTagline;
    document.getElementById('nav-brand-name').textContent = store.brandName;
    document.getElementById('nav-brand-mark').textContent = (store.brandName || 'T')[0].toUpperCase();
    document.getElementById('footer-brand-name').textContent = store.brandName;
    document.getElementById('footer-tagline').textContent = ` — ${store.footerTagline}`;

    container.innerHTML = `
      <div class="container page-wrap">
        <div class="page-title-row">
          <div>
            <h2 style="margin-bottom:4px;">${esc(settings.brand_name)} Admin Control Desk</h2>
            <p class="muted" style="margin:0;">Full owner control: confirm manual payments, verify &amp; release credentials, edit any user, deal, review, content, or site setting.</p>
          </div>
          <span class="badge badge-blue">Signed in as @${esc(store.user.username)}</span>
        </div>

        <div class="grid-4" style="margin-bottom:20px;">
          <div class="card"><div class="muted" style="font-size:.78rem;">Awaiting Payment</div><div style="font-size:1.5rem;font-weight:800;color:var(--warning);">${counts.awaitingPayment}</div></div>
          <div class="card"><div class="muted" style="font-size:.78rem;">Creds to Verify/Release</div><div style="font-size:1.5rem;font-weight:800;color:var(--blue-primary);">${counts.awaitingCredRelease}</div></div>
          <div class="card"><div class="muted" style="font-size:.78rem;">Pending Withdrawals</div><div style="font-size:1.5rem;font-weight:800;color:var(--blue-deep);">${counts.pendingWithdrawals}</div></div>
          <div class="card"><div class="muted" style="font-size:.78rem;">Open Disputes</div><div style="font-size:1.5rem;font-weight:800;color:var(--danger);">${counts.disputedDeals}</div></div>
        </div>

        <div class="tabs">
          <button type="button" class="tab-btn ${currentTab === 'deals' ? 'active' : ''}" data-tab="deals">Deals (${dealsRes.deals.length})</button>
          <button type="button" class="tab-btn ${currentTab === 'withdrawals' ? 'active' : ''}" data-tab="withdrawals">Withdrawals (${withdrawalsRes.withdrawals.length})</button>
          <button type="button" class="tab-btn ${currentTab === 'users' ? 'active' : ''}" data-tab="users">Users &amp; Balances (${usersRes.users.length})</button>
          <button type="button" class="tab-btn ${currentTab === 'auth_logs' ? 'active' : ''}" data-tab="auth_logs">Logins &amp; Signups (${authLogsRes.logs.length})</button>
          <button type="button" class="tab-btn ${currentTab === 'reviews' ? 'active' : ''}" data-tab="reviews">Reviews (${reviewsRes.reviews.length})</button>
          <button type="button" class="tab-btn ${currentTab === 'settings' ? 'active' : ''}" data-tab="settings">Edit Everything &amp; Security</button>
        </div>

        <div id="admin-tab-body"></div>
      </div>
    `;

    container.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentTab = btn.dataset.tab;
        renderTabContent();
      });
    });

    const body = document.getElementById('admin-tab-body');

    if (currentTab === 'deals') {
      body.innerHTML = `
        <div class="card">
          <h3>Manage &amp; Edit All Escrow Deals</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th><th>Platform / Account</th><th>Buyer / Seller</th><th>Price / Buyer Total</th><th>Status</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${dealsRes.deals
                  .map(
                    (d) => `
                  <tr>
                    <td><strong>${esc(d.deal_code)}</strong></td>
                    <td><span class="badge badge-blue" style="margin-right:4px;">${esc(d.platform || 'Instagram')}</span> ${esc(d.ig_handle)}</td>
                    <td>@${esc(d.buyer_username)} &rarr; @${esc(d.seller_username)}</td>
                    <td>${fmtUsd(d.agreed_price_usd)} <span class="muted">(+${fmtUsd(d.fee_amount_usd)} fee = ${fmtUsd(d.buyer_total_usd)})</span></td>
                    <td>${statusBadge(d.status)}</td>
                    <td style="display:flex;gap:6px;flex-wrap:wrap;">
                      <a href="/deals/${d.id}" data-link="/deals/${d.id}" class="btn btn-outline btn-sm">Room &amp; Chat</a>
                      ${
                        d.status === 'awaiting_payment'
                          ? `<button type="button" class="btn btn-primary btn-sm adm-pay-btn" data-id="${d.id}">Confirm Payment</button>`
                          : ''
                      }
                      ${
                        d.creds_submitted_at
                          ? `<button type="button" class="btn btn-mid btn-sm adm-creds-btn" data-id="${d.id}">View Creds</button>`
                          : ''
                      }
                      ${
                        d.status === 'credentials_submitted'
                          ? `<button type="button" class="btn btn-success btn-sm adm-rel-btn" data-id="${d.id}">Release to Buyer</button>`
                          : ''
                      }
                      <button type="button" class="btn btn-outline btn-sm adm-edit-deal-btn" data-id="${d.id}">Edit</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      body.querySelectorAll('.adm-pay-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await apiFetch(`/api/admin/deals/${btn.dataset.id}/confirm-payment`, { method: 'POST' });
          showToast('Payment Confirmed!', 'Seller notified to transfer account.');
          renderTabContent();
        });
      });

      body.querySelectorAll('.adm-rel-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await apiFetch(`/api/admin/deals/${btn.dataset.id}/release-credentials`, { method: 'POST' });
          showToast('Credentials Released!', 'Buyer can now inspect & confirm.');
          renderTabContent();
        });
      });

      body.querySelectorAll('.adm-creds-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const data = await apiFetch(`/api/admin/deals/${btn.dataset.id}/credentials`);
          const c = data.credentials;
          openModal(
            `Decrypted Credentials (Deal #${btn.dataset.id})`,
            `
              <div style="display:grid;gap:8px;font-size:.92rem;">
                <div><strong>Account Handle / URL:</strong> <span class="mono">${esc(c.igHandle)}</span></div>
                <div><strong>Account Password:</strong> <span class="mono">${esc(c.igPassword)}</span></div>
                <div><strong>Linked Email:</strong> <span class="mono">${esc(c.originalEmail)}</span></div>
                <div><strong>Email Password:</strong> <span class="mono">${esc(c.emailPassword)}</span></div>
                <div><strong>2FA / Codes:</strong> <span class="mono">${esc(c.twoFaCodes || '—')}</span></div>
                <div><strong>Notes:</strong> ${esc(c.recoveryNotes || '—')}</div>
              </div>
            `
          );
        });
      });

      body.querySelectorAll('.adm-edit-deal-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const d = dealsRes.deals.find((x) => Number(x.id) === Number(btn.dataset.id));
          const platforms = getPlatformsList();
          openModal(
            `Edit Deal ${d.deal_code}`,
            `
              <form id="adm-edit-deal-form">
                <div class="form-group">
                  <label class="form-label">Social Media Platform</label>
                  <select class="form-control" id="ed-platform">
                    ${platforms
                      .map((p) => `<option value="${esc(p)}" ${p === (d.platform || 'Instagram') ? 'selected' : ''}>${esc(p)}</option>`)
                      .join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Account Handle / Channel</label>
                  <input type="text" class="form-control" id="ed-ig" value="${esc(d.ig_handle)}" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Deal Status</label>
                  <select class="form-control" id="ed-status">
                    ${[
                      'awaiting_payment',
                      'payment_received',
                      'credentials_submitted',
                      'credentials_released',
                      'completed',
                      'disputed',
                      'cancelled_refunded'
                    ]
                      .map((s) => `<option value="${s}" ${s === d.status ? 'selected' : ''}>${s}</option>`)
                      .join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Agreed Price ($)</label>
                  <input type="number" step="0.01" class="form-control" id="ed-price" value="${d.agreed_price_usd}" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Escrow Fee % (Buyer Pays)</label>
                  <input type="number" step="0.1" class="form-control" id="ed-fee" value="${d.fee_percent}" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Notes</label>
                  <textarea class="form-control" id="ed-notes">${esc(d.notes)}</textarea>
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%;">Save Deal Changes</button>
              </form>
            `,
            (close) => {
              document.getElementById('adm-edit-deal-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                await apiFetch(`/api/admin/deals/${d.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    platform: document.getElementById('ed-platform').value,
                    igHandle: document.getElementById('ed-ig').value,
                    status: document.getElementById('ed-status').value,
                    agreedPriceUsd: Number(document.getElementById('ed-price').value),
                    feePercent: Number(document.getElementById('ed-fee').value),
                    notes: document.getElementById('ed-notes').value
                  })
                });
                close();
                showToast('Deal updated');
                renderTabContent();
              });
            }
          );
        });
      });
    } else if (currentTab === 'withdrawals') {
      body.innerHTML = `
        <div class="card">
          <h3>Manual Withdrawal Queue (USDT / PayPal within ${esc(settings.withdrawal_sla_days)} days)</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>User</th><th>Amount</th><th>Method</th><th>Destination</th><th>Requested</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${withdrawalsRes.withdrawals
                  .map(
                    (w) => `
                  <tr>
                    <td><strong>@${esc(w.username)}</strong><div class="muted" style="font-size:.76rem;">${esc(w.email)}</div></td>
                    <td><strong>${fmtUsd(w.amount_usd)}</strong></td>
                    <td>${esc(w.method.toUpperCase())}${w.usdt_network ? ` (${esc(w.usdt_network)})` : ''}</td>
                    <td class="mono" style="font-size:.8rem;">${esc(w.destination)}</td>
                    <td style="font-size:.8rem;">${fmtDate(w.created_at)}</td>
                    <td><span class="badge ${
                      w.status === 'paid' ? 'badge-green' : w.status === 'rejected' ? 'badge-red' : 'badge-amber'
                    }">${esc(w.status)}</span></td>
                    <td>
                      ${
                        w.status === 'pending'
                          ? `<button type="button" class="btn btn-primary btn-sm adm-wd-btn" data-id="${w.id}">Process Payout</button>`
                          : `<span class="muted" style="font-size:.78rem;">${esc(w.admin_tx_ref || w.admin_note || 'Done')}</span>`
                      }
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      body.querySelectorAll('.adm-wd-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const w = withdrawalsRes.withdrawals.find((x) => Number(x.id) === Number(btn.dataset.id));
          openModal(
            `Process ${fmtUsd(w.amount_usd)} Withdrawal (@${w.username})`,
            `
              <p style="font-size:.9rem;">
                <strong>Method:</strong> ${esc(w.method.toUpperCase())} ${esc(w.usdt_network || '')}<br/>
                <strong>Destination:</strong> <span class="mono">${esc(w.destination)}</span>
              </p>
              <form id="wd-proc-form">
                <div class="form-group">
                  <label class="form-label">Decision</label>
                  <select class="form-control" id="wdp-action">
                    <option value="paid">Mark Paid (Sent Manually)</option>
                    <option value="rejected">Reject &amp; Refund to User Balance</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Transaction ID / PayPal Reference</label>
                  <input type="text" class="form-control" id="wdp-ref" placeholder="TX hash or PayPal reference ID" />
                </div>
                <div class="form-group">
                  <label class="form-label">Note (optional)</label>
                  <input type="text" class="form-control" id="wdp-note" />
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%;">Confirm</button>
              </form>
            `,
            (close) => {
              document.getElementById('wd-proc-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                await apiFetch(`/api/admin/withdrawals/${w.id}/process`, {
                  method: 'POST',
                  body: JSON.stringify({
                    action: document.getElementById('wdp-action').value,
                    adminTxRef: document.getElementById('wdp-ref').value,
                    adminNote: document.getElementById('wdp-note').value
                  })
                });
                close();
                showToast('Withdrawal updated');
                renderTabContent();
              });
            }
          );
        });
      });
    } else if (currentTab === 'users') {
      body.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <h3 style="margin:0;">Create, Edit &amp; Delete Any User</h3>
            <button type="button" class="btn btn-primary btn-sm" id="adm-new-user-btn">+ Create User / Admin</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>@username &amp; Name</th><th>Email &amp; Auth</th><th>Role</th><th>Balance</th><th>Logins &amp; Last Seen</th><th>Stats</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${usersRes.users
                  .map(
                    (u) => `
                  <tr>
                    <td>
                      <strong>@${esc(u.username || 'unset')}</strong>
                      <div class="muted" style="font-size:.76rem;">${esc(u.displayName)}</div>
                      ${u.bio ? `<div class="muted" style="font-size:.72rem;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.bio)}</div>` : ''}
                    </td>
                    <td>
                      <div>${esc(u.email)}</div>
                      <span class="badge badge-slate" style="font-size:.7rem;margin-top:3px;">${esc(u.authProvider || 'gmail')}</span>
                    </td>
                    <td><span class="badge ${u.role === 'admin' ? 'badge-blue' : 'badge-slate'}">${esc(u.role)}</span></td>
                    <td><strong>${fmtUsd(u.balanceUsd)}</strong></td>
                    <td style="font-size:.78rem;">
                      <div><strong>${u.loginCount || 0}</strong> logins</div>
                      <div class="muted">Last: ${u.lastLoginAt ? fmtDate(u.lastLoginAt) : 'Never'}</div>
                      <div class="muted">Joined: ${fmtDate(u.createdAt)}</div>
                    </td>
                    <td style="font-size:.8rem;">Sold: ${u.stats.accountsSold} &middot; Bought: ${u.stats.accountsBought} &middot; ${u.stats.averageRating || 'New'}★</td>
                    <td style="display:flex;gap:6px;">
                      <button type="button" class="btn btn-outline btn-sm adm-edit-user-btn" data-id="${u.id}">Edit</button>
                      ${
                        u.id !== store.user.id
                          ? `<button type="button" class="btn btn-danger btn-sm adm-del-user-btn" data-id="${u.id}">Delete</button>`
                          : ''
                      }
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('adm-new-user-btn').addEventListener('click', () => {
        openModal(
          'Create New User / Admin',
          `
            <form id="adm-create-user-form">
              <div class="form-group"><label class="form-label">Email</label><input type="email" class="form-control" id="cu-email" required /></div>
              <div class="form-group"><label class="form-label">@username</label><input type="text" class="form-control" id="cu-username" required /></div>
              <div class="form-group"><label class="form-label">Display Name</label><input type="text" class="form-control" id="cu-display" /></div>
              <div class="form-group"><label class="form-label">Password (min 6 chars)</label><input type="password" class="form-control" id="cu-pass" minlength="6" required /></div>
              <div class="form-group"><label class="form-label">Starting Balance ($)</label><input type="number" step="0.01" min="0" class="form-control" id="cu-bal" value="0" /></div>
              <div class="form-group"><label class="form-label">Role</label><select class="form-control" id="cu-role"><option value="user">Trader (user)</option><option value="admin">Admin (admin)</option></select></div>
              <button type="submit" class="btn btn-primary" style="width:100%;">Create Account</button>
            </form>
          `,
          (close) => {
            document.getElementById('adm-create-user-form').addEventListener('submit', async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/api/admin/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    email: document.getElementById('cu-email').value,
                    username: document.getElementById('cu-username').value,
                    displayName: document.getElementById('cu-display').value,
                    password: document.getElementById('cu-pass').value,
                    balanceUsd: Number(document.getElementById('cu-bal').value),
                    role: document.getElementById('cu-role').value
                  })
                });
                close();
                showToast('Account created');
                renderTabContent();
              } catch (err) {
                showToast('Error', err.message);
              }
            });
          }
        );
      });

      body.querySelectorAll('.adm-del-user-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await apiFetch(`/api/admin/users/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('User deleted');
          renderTabContent();
        });
      });

      body.querySelectorAll('.adm-edit-user-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = usersRes.users.find((x) => Number(x.id) === Number(btn.dataset.id));
          openModal(
            `Edit User @${u.username || u.email}`,
            `
              <form id="adm-edit-user-form">
                <div class="form-group"><label class="form-label">@username</label><input type="text" class="form-control" id="eu-username" value="${esc(u.username || '')}" /></div>
                <div class="form-group"><label class="form-label">Email</label><input type="email" class="form-control" id="eu-email" value="${esc(u.email)}" required /></div>
                <div class="form-group"><label class="form-label">Display Name</label><input type="text" class="form-control" id="eu-display" value="${esc(u.displayName)}" /></div>
                <div class="form-group"><label class="form-label">Bio</label><textarea class="form-control" id="eu-bio">${esc(u.bio || '')}</textarea></div>
                <div class="form-group"><label class="form-label">Balance (USD $)</label><input type="number" step="0.01" min="0" class="form-control" id="eu-balance" value="${u.balanceUsd}" required /></div>
                <div class="form-group"><label class="form-label">Balance Adjustment Note (if changed)</label><input type="text" class="form-control" id="eu-bal-note" placeholder="e.g. Manual bonus / correction" /></div>
                <div class="form-group"><label class="form-label">Reset Password (leave blank to keep)</label><input type="password" class="form-control" id="eu-pass" placeholder="New password..." /></div>
                <div class="form-group">
                  <label class="form-label">Role</label>
                  <select class="form-control" id="eu-role">
                    <option value="user" ${u.role === 'user' ? 'selected' : ''}>Trader (user)</option>
                    <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Escrow Admin (admin)</option>
                  </select>
                </div>
                <hr style="border:none;border-top:1px solid var(--border-soft);margin:14px 0;" />
                <div style="font-weight:700;font-size:.86rem;margin-bottom:8px;">Displayed Stat Overrides (leave blank for automatic)</div>
                <div class="grid-2">
                  <div class="form-group"><label class="form-label">Total Earned ($)</label><input type="number" step="0.01" min="0" class="form-control" id="eu-ov-earned" value="${esc(u.overrides?.earnedUsd ?? '')}" placeholder="Auto: ${u.stats.totalEarnedUsd}" /></div>
                  <div class="form-group"><label class="form-label">Total Spent ($)</label><input type="number" step="0.01" min="0" class="form-control" id="eu-ov-spent" value="${esc(u.overrides?.spentUsd ?? '')}" placeholder="Auto: ${u.stats.totalSpentUsd}" /></div>
                  <div class="form-group"><label class="form-label">Accounts Sold</label><input type="number" min="0" class="form-control" id="eu-ov-sold" value="${esc(u.overrides?.soldCount ?? '')}" placeholder="Auto: ${u.stats.accountsSold}" /></div>
                  <div class="form-group"><label class="form-label">Accounts Bought</label><input type="number" min="0" class="form-control" id="eu-ov-bought" value="${esc(u.overrides?.boughtCount ?? '')}" placeholder="Auto: ${u.stats.accountsBought}" /></div>
                  <div class="form-group"><label class="form-label">Rating (0–5)</label><input type="number" step="0.1" min="0" max="5" class="form-control" id="eu-ov-rating" value="${esc(u.overrides?.rating ?? '')}" placeholder="Auto: ${u.stats.averageRating}" /></div>
                  <div class="form-group"><label class="form-label">Review Count</label><input type="number" min="0" class="form-control" id="eu-ov-revcount" value="${esc(u.overrides?.reviewCount ?? '')}" placeholder="Auto: ${u.stats.reviewCount}" /></div>
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%;">Save User Changes</button>
              </form>
            `,
            (close) => {
              document.getElementById('adm-edit-user-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                await apiFetch(`/api/admin/users/${u.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    username: document.getElementById('eu-username').value,
                    email: document.getElementById('eu-email').value,
                    displayName: document.getElementById('eu-display').value,
                    bio: document.getElementById('eu-bio').value,
                    balanceUsd: Number(document.getElementById('eu-balance').value),
                    balanceNote: document.getElementById('eu-bal-note').value,
                    newPassword: document.getElementById('eu-pass').value,
                    role: document.getElementById('eu-role').value,
                    overrides: {
                      earnedUsd: document.getElementById('eu-ov-earned').value,
                      spentUsd: document.getElementById('eu-ov-spent').value,
                      soldCount: document.getElementById('eu-ov-sold').value,
                      boughtCount: document.getElementById('eu-ov-bought').value,
                      rating: document.getElementById('eu-ov-rating').value,
                      reviewCount: document.getElementById('eu-ov-revcount').value
                    }
                  })
                });
                close();
                showToast('User updated');
                renderTabContent();
              });
            }
          );
        });
      });
    } else if (currentTab === 'auth_logs') {
      body.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <div>
              <h3 style="margin:0;">Login &amp; Signup Activity Log</h3>
              <div class="muted" style="font-size:.84rem;">Shows everyone who signed up or logged in, the exact email/@username they entered, display name, method, IP, and timestamp.</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input type="search" id="auth-log-filter" class="form-control" style="width:240px;padding:7px 12px;" placeholder="Filter by email, @username, event..." />
              <button type="button" class="btn btn-danger btn-sm" id="adm-clear-authlogs-btn">Clear Logs</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Entered Email / @username</th>
                  <th>Account Filled (@username &amp; Name)</th>
                  <th>Email</th>
                  <th>Method</th>
                  <th>Status &amp; Details</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody id="auth-logs-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      const tbody = document.getElementById('auth-logs-tbody');
      const filterInput = document.getElementById('auth-log-filter');

      function renderLogs(query = '') {
        const q = query.trim().toLowerCase();
        const filtered = q
          ? authLogsRes.logs.filter((l) =>
              `${l.event_type} ${l.entered_identifier} ${l.email} ${l.username} ${l.display_name} ${l.auth_provider} ${l.status} ${l.detail}`
                .toLowerCase()
                .includes(q)
            )
          : authLogsRes.logs;

        if (filtered.length === 0) {
          tbody.innerHTML = `<tr><td colspan="8" class="muted" style="text-align:center;padding:18px;">No login or signup events recorded yet.</td></tr>`;
          return;
        }

        tbody.innerHTML = filtered
          .map(
            (l) => `
          <tr>
            <td style="font-size:.78rem;white-space:nowrap;">${fmtDate(l.created_at)}</td>
            <td><span class="badge ${
              l.status === 'failed'
                ? 'badge-red'
                : l.event_type.includes('signup') || l.event_type.includes('onboarding')
                  ? 'badge-green'
                  : 'badge-blue'
            }">${esc(l.event_type)}</span></td>
            <td class="mono" style="font-size:.82rem;">${esc(l.entered_identifier || '—')}</td>
            <td>
              <strong>${l.username ? `@${esc(l.username)}` : '—'}</strong>
              <div class="muted" style="font-size:.76rem;">${esc(l.display_name || '')}</div>
            </td>
            <td style="font-size:.84rem;">${esc(l.email || '—')}</td>
            <td><span class="badge badge-slate">${esc(l.auth_provider)}</span></td>
            <td style="font-size:.8rem;">
              <strong style="color:${l.status === 'success' ? 'var(--success)' : 'var(--danger)'};">${esc(l.status)}</strong>
              <div class="muted">${esc(l.detail)}</div>
            </td>
            <td class="mono" style="font-size:.76rem;">${esc(l.ip_address || 'local')}</td>
          </tr>
        `
          )
          .join('');
      }

      renderLogs();
      filterInput.addEventListener('input', () => renderLogs(filterInput.value));

      document.getElementById('adm-clear-authlogs-btn').addEventListener('click', async () => {
        await apiFetch('/api/admin/auth-logs', { method: 'DELETE' });
        showToast('Auth logs cleared');
        renderTabContent();
      });
    } else if (currentTab === 'reviews') {
      const userOptions = usersRes.users
        .filter((u) => u.username)
        .map((u) => `<option value="${esc(u.username)}">@${esc(u.username)} (${esc(u.displayName)})</option>`)
        .join('');
      const platforms = getPlatformsList();

      body.innerHTML = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <h3 style="margin:0;">Add, Moderate &amp; Edit Reviews</h3>
            <button type="button" class="btn btn-primary btn-sm" id="adm-add-rev-btn">+ Add Review</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Deal</th><th>From &rarr; To</th><th>Rating</th><th>Comment</th><th>Home Featured</th><th>Action</th></tr></thead>
              <tbody>
                ${reviewsRes.reviews
                  .map(
                    (r) => `
                  <tr>
                    <td>${esc(r.deal_code)} <div class="muted" style="font-size:.74rem;">${esc(r.platform)} &middot; ${esc(r.ig_handle)}</div></td>
                    <td>@${esc(r.reviewer_username)} &rarr; @${esc(r.reviewee_username)}</td>
                    <td class="stars">${renderStars(r.rating)}</td>
                    <td style="max-width:300px;">${esc(r.comment)}</td>
                    <td>${r.featured_on_home ? 'Yes' : 'Hidden'}</td>
                    <td style="display:flex;gap:6px;">
                      <button type="button" class="btn btn-outline btn-sm adm-edit-rev-btn" data-id="${r.id}">Edit</button>
                      <button type="button" class="btn btn-danger btn-sm adm-del-rev-btn" data-id="${r.id}">Delete</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('adm-add-rev-btn').addEventListener('click', () => {
        openModal(
          'Add Verified Review',
          `
            <form id="adm-new-rev-form">
              <div class="form-group"><label class="form-label">Reviewer (@username)</label><select class="form-control" id="nr-from">${userOptions}</select></div>
              <div class="form-group"><label class="form-label">Reviewee (@username)</label><select class="form-control" id="nr-to">${userOptions}</select></div>
              <div class="grid-2">
                <div class="form-group"><label class="form-label">Reviewer Role</label><select class="form-control" id="nr-role"><option value="buyer">Buyer</option><option value="seller">Seller</option></select></div>
                <div class="form-group"><label class="form-label">Rating (1–5)</label><input type="number" min="1" max="5" class="form-control" id="nr-rating" value="5" required /></div>
              </div>
              <div class="grid-2">
                <div class="form-group"><label class="form-label">Platform</label><select class="form-control" id="nr-plat">${platforms.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></div>
                <div class="form-group"><label class="form-label">Account Handle</label><input type="text" class="form-control" id="nr-handle" value="@verified.account" required /></div>
              </div>
              <div class="form-group"><label class="form-label">Comment</label><textarea class="form-control" id="nr-comment" required placeholder="Smooth and fast escrow transfer..."></textarea></div>
              <div class="form-group"><label><input type="checkbox" id="nr-feat" checked /> Show on Home Page Reviews</label></div>
              <button type="submit" class="btn btn-primary" style="width:100%;">Publish Review</button>
            </form>
          `,
          (close) => {
            document.getElementById('adm-new-rev-form').addEventListener('submit', async (e) => {
              e.preventDefault();
              await apiFetch('/api/admin/reviews', {
                method: 'POST',
                body: JSON.stringify({
                  reviewerUsername: document.getElementById('nr-from').value,
                  revieweeUsername: document.getElementById('nr-to').value,
                  reviewerRole: document.getElementById('nr-role').value,
                  rating: Number(document.getElementById('nr-rating').value),
                  platform: document.getElementById('nr-plat').value,
                  handle: document.getElementById('nr-handle').value,
                  comment: document.getElementById('nr-comment').value,
                  featuredOnHome: document.getElementById('nr-feat').checked
                })
              });
              close();
              showToast('Review added!');
              renderTabContent();
            });
          }
        );
      });

      body.querySelectorAll('.adm-edit-rev-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const r = reviewsRes.reviews.find((x) => Number(x.id) === Number(btn.dataset.id));
          openModal(
            'Edit Review',
            `
              <form id="adm-rev-form">
                <div class="form-group"><label class="form-label">Rating (1–5)</label><input type="number" min="1" max="5" class="form-control" id="er-rating" value="${r.rating}" required /></div>
                <div class="form-group"><label class="form-label">Comment</label><textarea class="form-control" id="er-comment" required>${esc(r.comment)}</textarea></div>
                <div class="form-group"><label><input type="checkbox" id="er-feat" ${r.featured_on_home ? 'checked' : ''} /> Show on Home Page Reviews</label></div>
                <button type="submit" class="btn btn-primary" style="width:100%;">Save Review</button>
              </form>
            `,
            (close) => {
              document.getElementById('adm-rev-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                await apiFetch(`/api/admin/reviews/${r.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    rating: Number(document.getElementById('er-rating').value),
                    comment: document.getElementById('er-comment').value,
                    featuredOnHome: document.getElementById('er-feat').checked
                  })
                });
                close();
                showToast('Review updated');
                renderTabContent();
              });
            }
          );
        });
      });

      body.querySelectorAll('.adm-del-rev-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await apiFetch(`/api/admin/reviews/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Review deleted');
          renderTabContent();
        });
      });
    } else if (currentTab === 'settings') {
      body.innerHTML = `
        <div class="grid-2">
          <div class="card">
            <h3>Edit Site Branding, Fees &amp; Home Page Content</h3>
            <form id="adm-settings-form">
              <div class="form-group"><label class="form-label">Website Brand Name</label><input type="text" class="form-control" id="set-brand" value="${esc(settings.brand_name)}" required /></div>
              <div class="form-group"><label class="form-label">Escrow Fee % (Paid by Buyer)</label><input type="number" step="0.1" min="0" class="form-control" id="set-fee" value="${esc(settings.escrow_fee_percent)}" required /></div>
              <div class="form-group"><label class="form-label">Minimum Withdrawal (USD $)</label><input type="number" min="1" class="form-control" id="set-minwd" value="${esc(settings.min_withdrawal_usd)}" required /></div>
              <div class="form-group"><label class="form-label">Manual Payout SLA (Days)</label><input type="number" min="1" class="form-control" id="set-sla" value="${esc(settings.withdrawal_sla_days)}" required /></div>
              <div class="form-group"><label class="form-label">Supported Social Platforms (comma-separated)</label><input type="text" class="form-control" id="set-platforms" value="${esc(settings.supported_platforms)}" required /></div>
              <div class="form-group"><label class="form-label">Hero Headline</label><input type="text" class="form-control" id="set-hero-h" value="${esc(settings.hero_headline)}" required /></div>
              <div class="form-group"><label class="form-label">Hero Subheadline</label><textarea class="form-control" id="set-hero-p" required>${esc(settings.hero_subheadline)}</textarea></div>
              <div class="form-group"><label class="form-label">"What We Do" Section Title</label><input type="text" class="form-control" id="set-wwd-t" value="${esc(settings.what_we_do_title)}" required /></div>
              <div class="form-group"><label class="form-label">"What We Do" Subtitle</label><textarea class="form-control" id="set-wwd-s" required>${esc(settings.what_we_do_subtitle)}</textarea></div>
              <div class="grid-2">
                <div class="form-group"><label class="form-label">Step 1 Title</label><input type="text" class="form-control" id="set-s1t" value="${esc(settings.step1_title)}" /></div>
                <div class="form-group"><label class="form-label">Step 2 Title</label><input type="text" class="form-control" id="set-s2t" value="${esc(settings.step2_title)}" /></div>
              </div>
              <div class="form-group"><label class="form-label">Step 1 Description</label><input type="text" class="form-control" id="set-s1b" value="${esc(settings.step1_body)}" /></div>
              <div class="form-group"><label class="form-label">Step 2 Description</label><input type="text" class="form-control" id="set-s2b" value="${esc(settings.step2_body)}" /></div>
              <div class="grid-2">
                <div class="form-group"><label class="form-label">Step 3 Title</label><input type="text" class="form-control" id="set-s3t" value="${esc(settings.step3_title)}" /></div>
                <div class="form-group"><label class="form-label">Step 4 Title</label><input type="text" class="form-control" id="set-s4t" value="${esc(settings.step4_title)}" /></div>
              </div>
              <div class="form-group"><label class="form-label">Step 3 Description</label><input type="text" class="form-control" id="set-s3b" value="${esc(settings.step3_body)}" /></div>
              <div class="form-group"><label class="form-label">Step 4 Description</label><input type="text" class="form-control" id="set-s4b" value="${esc(settings.step4_body)}" /></div>
              <div class="form-group"><label class="form-label">Buyer Manual Payment Instructions</label><textarea class="form-control" id="set-pay-inst" required>${esc(settings.payment_instructions)}</textarea></div>
              <div class="form-group"><label class="form-label">Footer Tagline</label><input type="text" class="form-control" id="set-footer" value="${esc(settings.footer_tagline)}" /></div>
              <button type="submit" class="btn btn-primary" style="width:100%;">Save All Site Content &amp; Settings</button>
            </form>
          </div>

          <div style="display:flex;flex-direction:column;gap:18px;">
            <div class="card">
              <h3>Change Admin Password</h3>
              <form id="adm-pw-form">
                <div class="form-group">
                  <label class="form-label">New Admin Password (min 6 chars)</label>
                  <input type="password" class="form-control" id="adm-new-pw" minlength="6" required />
                </div>
                <button type="submit" class="btn btn-primary">Update Admin Password</button>
              </form>
            </div>

            <div class="card">
              <h3>Database Backup &amp; Demo Data</h3>
              <p class="muted">
                All accounts, deals, encrypted credentials, chats, withdrawals, and reviews are stored safely in your database (PostgreSQL via <code>DATABASE_URL</code> on cloud hosting, or <code>data/escrow.db</code> locally). Download a safe snapshot backup anytime:
              </p>
              <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px;">
                <button type="button" class="btn btn-primary" id="adm-download-backup-btn">Download Database Backup</button>
              </div>
              <hr style="border:none;border-top:1px solid var(--border-soft);margin:14px 0;" />
              <p class="muted">
                Currently <strong>${counts.demoRecords}</strong> demo records exist (sample traders &amp; Home Page reviews).
                Click below when you're ready to launch live with zero sample data.
              </p>
              <button type="button" class="btn btn-danger" id="clear-demo-btn">Clear Demo Data</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('adm-settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            brand_name: document.getElementById('set-brand').value,
            escrow_fee_percent: document.getElementById('set-fee').value,
            min_withdrawal_usd: document.getElementById('set-minwd').value,
            withdrawal_sla_days: document.getElementById('set-sla').value,
            supported_platforms: document.getElementById('set-platforms').value,
            hero_headline: document.getElementById('set-hero-h').value,
            hero_subheadline: document.getElementById('set-hero-p').value,
            what_we_do_title: document.getElementById('set-wwd-t').value,
            what_we_do_subtitle: document.getElementById('set-wwd-s').value,
            step1_title: document.getElementById('set-s1t').value,
            step1_body: document.getElementById('set-s1b').value,
            step2_title: document.getElementById('set-s2t').value,
            step2_body: document.getElementById('set-s2b').value,
            step3_title: document.getElementById('set-s3t').value,
            step3_body: document.getElementById('set-s3b').value,
            step4_title: document.getElementById('set-s4t').value,
            step4_body: document.getElementById('set-s4b').value,
            payment_instructions: document.getElementById('set-pay-inst').value,
            footer_tagline: document.getElementById('set-footer').value
          })
        });
        showToast('All Site Settings Saved!');
        renderTabContent();
      });

      document.getElementById('adm-pw-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await apiFetch('/api/admin/change-password', {
          method: 'POST',
          body: JSON.stringify({ newPassword: document.getElementById('adm-new-pw').value })
        });
        document.getElementById('adm-new-pw').value = '';
        showToast('Admin password updated!');
      });

      document.getElementById('adm-download-backup-btn').addEventListener('click', async () => {
        const res = await fetch('/api/admin/backup', {
          headers: { Authorization: `Bearer ${getToken()}` }
        });
        if (!res.ok) {
          showToast('Backup failed');
          return;
        }
        const disp = res.headers.get('content-disposition') || '';
        const match = disp.match(/filename="?([^"]+)"?/i);
        const isJson = (res.headers.get('content-type') || '').includes('application/json');
        const fallbackName = `transferly-backup-${new Date().toISOString().slice(0, 10)}.${isJson ? 'json' : 'db'}`;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = match ? match[1] : fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('Backup downloaded!');
      });

      document.getElementById('clear-demo-btn').addEventListener('click', async () => {
        await apiFetch('/api/admin/clear-demo', { method: 'POST' });
        showToast('Demo Data Cleared!');
        renderTabContent();
      });
    }
  }

  await renderTabContent();
}
