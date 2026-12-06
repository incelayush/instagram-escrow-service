import {
  apiFetch,
  esc,
  fmtDate,
  fmtUsd,
  getPlatformsList,
  openModal,
  renderStars,
  showToast,
  statusBadge,
  store
} from '../api.js';

export function openCreateDealModal(counterpartyUsername, navigate) {
  if (!store.user) {
    const back = counterpartyUsername ? `/u/${counterpartyUsername}` : '/deals';
    navigate(`/login?next=${encodeURIComponent(back)}`);
    return;
  }

  const platforms = getPlatformsList();

  openModal(
    `Start Escrow Deal with @${counterpartyUsername}`,
    `
      <div class="alert alert-info" style="font-size:.85rem;">
        <strong>How the Escrow Fee Works:</strong> The <strong>Buyer pays the escrow fee</strong> on top of the agreed account price.
        The Seller gets a notification confirming that Buyer is paying the fee and receives <strong>100% of the agreed price</strong> in their Balance.
      </div>
      <div id="deal-modal-err" class="alert alert-danger hidden"></div>
      <form id="create-deal-form">
        <div class="form-group">
          <label class="form-label">Counterparty @username</label>
          <input type="text" class="form-control" id="deal-counterparty" value="${esc(counterpartyUsername)}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Your Role in This Deal</label>
          <select class="form-control" id="deal-my-role">
            <option value="buyer">I am the Buyer (paying for the social account)</option>
            <option value="seller">I am the Seller (selling the social account)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Social Media Platform</label>
          <select class="form-control" id="deal-platform">
            ${platforms.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Account @handle or Channel Being Traded</label>
          <input type="text" class="form-control" id="deal-ig-handle" placeholder="@travel.aesthetic or youtube.com/@channel" required />
        </div>
        <div class="form-group">
          <label class="form-label">Agreed Price (USD $)</label>
          <input type="number" step="0.01" min="5" class="form-control" id="deal-price" placeholder="500" required />
        </div>
        <div class="form-group">
          <label class="form-label">Terms / Notes (optional)</label>
          <textarea class="form-control" id="deal-notes" placeholder="Includes original email, 2FA disabled before transfer..."></textarea>
        </div>
        <button type="submit" class="btn btn-primary" style="width:100%;">Create Escrow Deal</button>
      </form>
    `,
    (close) => {
      document.getElementById('create-deal-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const { deal } = await apiFetch('/api/deals', {
            method: 'POST',
            body: JSON.stringify({
              counterpartyUsername: document.getElementById('deal-counterparty').value,
              myRole: document.getElementById('deal-my-role').value,
              platform: document.getElementById('deal-platform').value,
              igHandle: document.getElementById('deal-ig-handle').value,
              agreedPriceUsd: Number(document.getElementById('deal-price').value),
              notes: document.getElementById('deal-notes').value
            })
          });
          close();
          showToast(`Escrow Deal ${deal.deal_code} Created!`, 'Open the Deal Room to proceed.');
          navigate(`/deals/${deal.id}`);
        } catch (err) {
          const box = document.getElementById('deal-modal-err');
          box.textContent = err.message;
          box.classList.remove('hidden');
        }
      });
    }
  );
}

export async function renderPublicProfile(container, username, navigate) {
  container.innerHTML = `<div class="container page-wrap"><p class="muted">Loading @${esc(username)}...</p></div>`;

  const data = await apiFetch(`/api/users/${encodeURIComponent(username)}`);
  const { profile, reviews, dealHistory } = data;
  const isMe = store.user && store.user.username === profile.username;

  container.innerHTML = `
    <div class="container page-wrap">
      <div class="card" style="margin-bottom:22px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:18px;flex-wrap:wrap;">
          <div style="display:flex;gap:16px;align-items:center;">
            <div class="avatar avatar-lg" style="background:${esc(profile.avatarColor)};">
              ${esc((profile.username || 'U')[0].toUpperCase())}
            </div>
            <div>
              <h2 style="margin-bottom:4px;">@${esc(profile.username)} ${
                profile.role === 'admin' ? '<span class="badge badge-blue">Official Escrow Admin</span>' : ''
              }</h2>
              <div class="muted" style="margin-bottom:6px;">${esc(profile.displayName)}</div>
              <div style="display:flex;align-items:center;gap:8px;font-size:.92rem;">
                <span class="stars">${renderStars(profile.stats.averageRating)}</span>
                <strong>${profile.stats.averageRating || 'No rating yet'}</strong>
                <span class="muted">(${profile.stats.reviewCount} verified reviews)</span>
              </div>
            </div>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            ${
              isMe
                ? `<a href="/profile" data-link="/profile" class="btn btn-primary">Edit My Profile &amp; Balance</a>`
                : `
                  <button type="button" class="btn btn-primary" id="pub-msg-btn">Message @${esc(profile.username)}</button>
                  ${
                    profile.role !== 'admin'
                      ? `<button type="button" class="btn btn-outline" id="pub-deal-btn">Start Escrow Deal</button>`
                      : ''
                  }
                `
            }
          </div>
        </div>

        <p style="margin:16px 0 8px;color:var(--ink-body);">${esc(profile.bio || 'No bio added yet.')}</p>
        ${
          profile.contactNote
            ? `<div class="muted" style="font-size:.86rem;">Note: ${esc(profile.contactNote)}</div>`
            : ''
        }

        <div class="grid-4" style="margin-top:18px;">
          <div style="background:var(--ice-bg);padding:14px;border-radius:10px;">
            <div class="muted" style="font-size:.8rem;">Total Earned (Seller)</div>
            <div style="font-size:1.35rem;font-weight:800;color:var(--blue-deep);">${fmtUsd(profile.stats.totalEarnedUsd)}</div>
          </div>
          <div style="background:var(--ice-bg);padding:14px;border-radius:10px;">
            <div class="muted" style="font-size:.8rem;">Accounts Sold</div>
            <div style="font-size:1.35rem;font-weight:800;">${profile.stats.accountsSold}</div>
          </div>
          <div style="background:var(--ice-bg);padding:14px;border-radius:10px;">
            <div class="muted" style="font-size:.8rem;">Accounts Bought</div>
            <div style="font-size:1.35rem;font-weight:800;">${profile.stats.accountsBought}</div>
          </div>
          <div style="background:var(--ice-bg);padding:14px;border-radius:10px;">
            <div class="muted" style="font-size:.8rem;">Total Spent (Buyer)</div>
            <div style="font-size:1.35rem;font-weight:800;">${fmtUsd(profile.stats.totalSpentUsd)}</div>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>Trade History (${dealHistory.length})</h3>
          ${
            dealHistory.length === 0
              ? `<p class="muted">No closed trades yet.</p>`
              : `<div class="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Deal</th><th>Account</th><th>Role</th><th>Partner</th><th>Price</th><th>Status</th></tr>
                    </thead>
                    <tbody>
                      ${dealHistory
                        .map(
                          (d) => `
                        <tr>
                          <td><strong>${esc(d.deal_code)}</strong></td>
                          <td><span class="badge badge-blue" style="margin-right:4px;">${esc(d.platform || 'Instagram')}</span> ${esc(d.ig_handle)}</td>
                          <td><span class="badge ${d.roleInDeal === 'seller' ? 'badge-green' : 'badge-blue'}">${esc(d.roleInDeal)}</span></td>
                          <td><a href="/u/${esc(d.counterpartyUsername)}" data-link="/u/${esc(d.counterpartyUsername)}" style="color:var(--blue-primary);font-weight:600;">@${esc(d.counterpartyUsername)}</a></td>
                          <td>${fmtUsd(d.agreed_price_usd)}</td>
                          <td>${statusBadge(d.status)}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>

        <div class="card">
          <h3>Verified Reviews (${reviews.length})</h3>
          ${
            reviews.length === 0
              ? `<p class="muted">No reviews received yet.</p>`
              : reviews
                  .map(
                    (r) => `
                <div style="padding:12px 0;border-bottom:1px solid var(--ice-bg);">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                    <div>
                      <a href="/u/${esc(r.reviewer_username)}" data-link="/u/${esc(r.reviewer_username)}" style="font-weight:700;color:var(--blue-primary);">@${esc(r.reviewer_username)}</a>
                      <span class="badge badge-slate" style="margin-left:6px;">${esc(r.reviewer_role)}</span>
                    </div>
                    <span class="stars">${renderStars(r.rating)}</span>
                  </div>
                  <p style="margin:4px 0;font-size:.9rem;">${esc(r.comment)}</p>
                  <div class="muted" style="font-size:.76rem;">${esc(r.deal_code)} &middot; ${esc(r.ig_handle)} &middot; ${fmtDate(r.created_at)}</div>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;

  const msgBtn = document.getElementById('pub-msg-btn');
  if (msgBtn) {
    msgBtn.addEventListener('click', async () => {
      if (!store.user) {
        navigate(`/login?next=${encodeURIComponent('/u/' + profile.username)}`);
        return;
      }
      const { thread } = await apiFetch('/api/messages/direct', {
        method: 'POST',
        body: JSON.stringify({ username: profile.username })
      });
      navigate(`/messages?thread=${thread.id}`);
    });
  }

  const dealBtn = document.getElementById('pub-deal-btn');
  if (dealBtn) {
    dealBtn.addEventListener('click', () => openCreateDealModal(profile.username, navigate));
  }
}

export async function renderMyProfile(container, navigate, onUserRefresh) {
  if (!store.user) {
    navigate('/login?next=%2Fprofile');
    return;
  }

  container.innerHTML = `<div class="container page-wrap"><p class="muted">Loading your profile &amp; balance...</p></div>`;

  const [meRes, walletRes, publicRes] = await Promise.all([
    apiFetch('/api/auth/me'),
    apiFetch('/api/users/me/wallet'),
    store.user.username ? apiFetch(`/api/users/${encodeURIComponent(store.user.username)}`) : Promise.resolve({ reviews: [], dealHistory: [] })
  ]);

  const user = meRes.user;
  await onUserRefresh(user);

  container.innerHTML = `
    <div class="container page-wrap">
      <div class="page-title-row">
        <div>
          <h2 style="margin-bottom:4px;">My Profile &amp; Balance</h2>
          <p class="muted" style="margin:0;">Manage your @username, public bio, earned balance, and USDT/PayPal withdrawals.</p>
        </div>
        ${
          user.username
            ? `<a href="/u/${esc(user.username)}" data-link="/u/${esc(user.username)}" class="btn btn-outline">View Public Profile</a>`
            : ''
        }
      </div>

      <!-- Balance & Withdraw Segment -->
      <div class="card" style="background:linear-gradient(135deg, var(--blue-primary), var(--blue-deep));color:var(--white);margin-bottom:22px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;">
          <div>
            <div style="font-size:.86rem;opacity:.88;">Available Escrow Balance</div>
            <div style="font-size:2.4rem;font-weight:800;font-family:'Plus Jakarta Sans',sans-serif;">${fmtUsd(walletRes.balanceUsd)}</div>
            <div style="font-size:.84rem;opacity:.9;margin-top:4px;">
              Credited automatically when you complete a deal as Seller &middot; Withdraw via USDT or PayPal (manual payout within ${walletRes.withdrawalSlaDays} days, min $${walletRes.minWithdrawalUsd})
            </div>
          </div>
          <button type="button" class="btn btn-white" id="open-withdraw-btn">Withdraw Balance</button>
        </div>
      </div>

      <!-- Stats -->
      <div class="grid-4" style="margin-bottom:22px;">
        <div class="card">
          <div class="muted" style="font-size:.82rem;">Rating</div>
          <div style="font-size:1.35rem;font-weight:800;"><span class="stars">${renderStars(user.stats.averageRating)}</span> ${user.stats.averageRating || 'New'}</div>
          <div class="muted" style="font-size:.78rem;">${user.stats.reviewCount} verified reviews</div>
        </div>
        <div class="card">
          <div class="muted" style="font-size:.82rem;">Total Earned</div>
          <div style="font-size:1.45rem;font-weight:800;color:var(--blue-primary);">${fmtUsd(user.stats.totalEarnedUsd)}</div>
        </div>
        <div class="card">
          <div class="muted" style="font-size:.82rem;">Accounts Sold</div>
          <div style="font-size:1.45rem;font-weight:800;">${user.stats.accountsSold}</div>
        </div>
        <div class="card">
          <div class="muted" style="font-size:.82rem;">Accounts Bought</div>
          <div style="font-size:1.45rem;font-weight:800;">${user.stats.accountsBought}</div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:22px;">
        <!-- Edit Profile -->
        <div class="card">
          <h3>Edit Profile</h3>
          <div id="prof-msg" class="alert hidden"></div>
          <form id="edit-profile-form">
            <div class="form-group">
              <label class="form-label">Email / Gmail</label>
              <input type="text" class="form-control" value="${esc(user.email)}" disabled />
            </div>
            <div class="form-group">
              <label class="form-label">@username ${
                user.usernameLocked && user.role !== 'admin'
                  ? '<span class="badge badge-slate">Locked after first deal</span>'
                  : ''
              }</label>
              <input type="text" class="form-control" id="prof-username" value="${esc(user.username || '')}" ${
                user.usernameLocked && user.role !== 'admin' ? 'disabled' : ''
              } required />
            </div>
            <div class="form-group">
              <label class="form-label">Display Name</label>
              <input type="text" class="form-control" id="prof-display" value="${esc(user.displayName)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">Bio (shown on public profile &amp; search)</label>
              <textarea class="form-control" id="prof-bio">${esc(user.bio)}</textarea>
            </div>
            <div class="form-group">
              <label class="form-label">Trader Availability / Contact Note</label>
              <input type="text" class="form-control" id="prof-contact" value="${esc(user.contactNote)}" placeholder="e.g. Online daily 10am-8pm UTC" />
            </div>
            <div class="form-group">
              <label class="form-label">Avatar Color</label>
              <select class="form-control" id="prof-color">
                <option value="#125BFB" ${user.avatarColor === '#125BFB' ? 'selected' : ''}>Royal Blue (#125BFB)</option>
                <option value="#1953D6" ${user.avatarColor === '#1953D6' ? 'selected' : ''}>Deep Blue (#1953D6)</option>
                <option value="#3E7FE9" ${user.avatarColor === '#3E7FE9' ? 'selected' : ''}>Vibrant Sky (#3E7FE9)</option>
                <option value="#161B26" ${user.avatarColor === '#161B26' ? 'selected' : ''}>Dark Slate (#161B26)</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">Save Profile Changes</button>
          </form>
        </div>

        <!-- Withdrawal Requests & Ledger -->
        <div class="card">
          <h3>Withdrawal Requests (7-Day Manual Payout)</h3>
          ${
            walletRes.withdrawals.length === 0
              ? `<p class="muted">No withdrawals requested yet.</p>`
              : `<div class="table-wrap" style="margin-bottom:18px;">
                  <table>
                    <thead><tr><th>Amount</th><th>Method</th><th>Destination</th><th>Status</th><th>Ref / Date</th></tr></thead>
                    <tbody>
                      ${walletRes.withdrawals
                        .map(
                          (w) => `
                        <tr>
                          <td><strong>${fmtUsd(w.amount_usd)}</strong></td>
                          <td>${esc(w.method.toUpperCase())}${w.usdt_network ? ` (${esc(w.usdt_network)})` : ''}</td>
                          <td class="mono" style="font-size:.78rem;">${esc(w.destination)}</td>
                          <td><span class="badge ${
                            w.status === 'paid' ? 'badge-green' : w.status === 'rejected' ? 'badge-red' : 'badge-amber'
                          }">${esc(w.status)}</span></td>
                          <td style="font-size:.78rem;">${esc(w.admin_tx_ref || 'Pending (≤7d)')}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }

          <h4 style="margin-top:16px;">Balance Ledger</h4>
          ${
            walletRes.ledger.length === 0
              ? `<p class="muted">No balance movements yet.</p>`
              : `<div class="table-wrap">
                  <table>
                    <thead><tr><th>Description</th><th>Amount</th><th>Balance</th></tr></thead>
                    <tbody>
                      ${walletRes.ledger
                        .map(
                          (l) => `
                        <tr>
                          <td style="font-size:.82rem;">${esc(l.description)}<div class="muted" style="font-size:.74rem;">${fmtDate(l.created_at)}</div></td>
                          <td style="font-weight:700;color:${l.amount_usd >= 0 ? 'var(--success)' : 'var(--danger)'};">
                            ${l.amount_usd >= 0 ? '+' : ''}${fmtUsd(l.amount_usd)}
                          </td>
                          <td>${fmtUsd(l.balance_after_usd)}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>

      <!-- Trade History & Reviews -->
      <div class="grid-2">
        <div class="card">
          <h3>My Closed Trade History</h3>
          ${
            publicRes.dealHistory.length === 0
              ? `<p class="muted">No completed trades yet.</p>`
              : `<div class="table-wrap">
                  <table>
                    <thead><tr><th>Deal</th><th>Platform &amp; Account</th><th>Role</th><th>Partner</th><th>Price</th><th>Status</th></tr></thead>
                    <tbody>
                      ${publicRes.dealHistory
                        .map(
                          (d) => `
                        <tr>
                          <td><a href="/deals/${d.id}" data-link="/deals/${d.id}" style="color:var(--blue-primary);font-weight:700;">${esc(d.deal_code)}</a></td>
                          <td><span class="badge badge-blue" style="margin-right:4px;">${esc(d.platform || 'Instagram')}</span> ${esc(d.ig_handle)}</td>
                          <td>${esc(d.roleInDeal)}</td>
                          <td>@${esc(d.counterpartyUsername)}</td>
                          <td>${fmtUsd(d.agreed_price_usd)}</td>
                          <td>${statusBadge(d.status)}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
        <div class="card">
          <h3>Reviews About Me</h3>
          ${
            publicRes.reviews.length === 0
              ? `<p class="muted">No reviews yet.</p>`
              : publicRes.reviews
                  .map(
                    (r) => `
                <div style="padding:10px 0;border-bottom:1px solid var(--ice-bg);">
                  <div style="display:flex;justify-content:space-between;">
                    <strong>@${esc(r.reviewer_username)} (${esc(r.reviewer_role)})</strong>
                    <span class="stars">${renderStars(r.rating)}</span>
                  </div>
                  <p style="margin:4px 0;font-size:.9rem;">${esc(r.comment)}</p>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="card" style="margin-top:22px;max-width:520px;">
        <h3>Change Password</h3>
        <div id="pw-change-msg" class="alert hidden"></div>
        <form id="user-change-pw-form">
          <div class="form-group">
            <label class="form-label">Current Password</label>
            <input type="password" class="form-control" id="upw-current" required />
          </div>
          <div class="form-group">
            <label class="form-label">New Password (min 6 characters)</label>
            <input type="password" class="form-control" id="upw-new" minlength="6" required />
          </div>
          <button type="submit" class="btn btn-outline">Update Password</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('user-change-pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgBox = document.getElementById('pw-change-msg');
    msgBox.className = 'alert hidden';
    try {
      await apiFetch('/api/users/me/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: document.getElementById('upw-current').value,
          newPassword: document.getElementById('upw-new').value
        })
      });
      document.getElementById('upw-current').value = '';
      document.getElementById('upw-new').value = '';
      msgBox.textContent = 'Password updated successfully!';
      msgBox.className = 'alert alert-success';
    } catch (err) {
      msgBox.textContent = err.message;
      msgBox.className = 'alert alert-danger';
    }
  });

  document.getElementById('edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = document.getElementById('prof-msg');
    box.className = 'alert hidden';
    try {
      const { user: updated } = await apiFetch('/api/users/me/profile', {
        method: 'PUT',
        body: JSON.stringify({
          username: document.getElementById('prof-username').value,
          displayName: document.getElementById('prof-display').value,
          bio: document.getElementById('prof-bio').value,
          contactNote: document.getElementById('prof-contact').value,
          avatarColor: document.getElementById('prof-color').value
        })
      });
      await onUserRefresh(updated);
      box.textContent = 'Profile updated!';
      box.className = 'alert alert-success';
    } catch (err) {
      box.textContent = err.message;
      box.className = 'alert alert-danger';
    }
  });

  document.getElementById('open-withdraw-btn').addEventListener('click', () => {
    openModal(
      'Withdraw Balance',
      `
        <div class="alert alert-info" style="font-size:.85rem;">
          Available Balance: <strong>${fmtUsd(walletRes.balanceUsd)}</strong> &middot;
          Minimum: <strong>$${walletRes.minWithdrawalUsd}</strong>.
          Admin sends manual USDT or PayPal payouts within <strong>${walletRes.withdrawalSlaDays} days</strong>.
        </div>
        <div id="wd-err" class="alert alert-danger hidden"></div>
        <form id="withdraw-form">
          <div class="form-group">
            <label class="form-label">Amount (USD $)</label>
            <input type="number" step="0.01" min="${walletRes.minWithdrawalUsd}" max="${walletRes.balanceUsd}" class="form-control" id="wd-amount" value="${walletRes.balanceUsd >= walletRes.minWithdrawalUsd ? walletRes.balanceUsd : ''}" required />
          </div>
          <div class="form-group">
            <label class="form-label">Payout Method</label>
            <select class="form-control" id="wd-method">
              <option value="usdt">USDT (Crypto Wallet Address)</option>
              <option value="paypal">PayPal (Email ID)</option>
            </select>
          </div>
          <div class="form-group" id="wd-network-group">
            <label class="form-label">USDT Network</label>
            <select class="form-control" id="wd-network">
              <option value="TRC-20">TRC-20 (Tron)</option>
              <option value="BEP-20">BEP-20 (BSC)</option>
              <option value="ERC-20">ERC-20 (Ethereum)</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" id="wd-dest-label">USDT Wallet Address</label>
            <input type="text" class="form-control" id="wd-dest" placeholder="Enter your USDT wallet address" required />
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;">Submit Withdrawal Request</button>
        </form>
      `,
      (close) => {
        const methodSel = document.getElementById('wd-method');
        const netGroup = document.getElementById('wd-network-group');
        const destLabel = document.getElementById('wd-dest-label');
        const destInput = document.getElementById('wd-dest');

        methodSel.addEventListener('change', () => {
          const isUsdt = methodSel.value === 'usdt';
          netGroup.classList.toggle('hidden', !isUsdt);
          destLabel.textContent = isUsdt ? 'USDT Wallet Address' : 'PayPal Email ID';
          destInput.placeholder = isUsdt ? 'Enter your USDT wallet address' : 'your-paypal@gmail.com';
        });

        document.getElementById('withdraw-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await apiFetch('/api/users/me/withdraw', {
              method: 'POST',
              body: JSON.stringify({
                amountUsd: Number(document.getElementById('wd-amount').value),
                method: methodSel.value,
                usdtNetwork: document.getElementById('wd-network').value,
                destination: destInput.value
              })
            });
            close();
            showToast('Withdrawal Requested!', `Admin will pay manually within ${walletRes.withdrawalSlaDays} days.`);
            renderMyProfile(container, navigate, onUserRefresh);
          } catch (err) {
            const errEl = document.getElementById('wd-err');
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
          }
        });
      }
    );
  });
}
