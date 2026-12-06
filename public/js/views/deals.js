import {
  apiFetch,
  esc,
  fmtDate,
  fmtUsd,
  openModal,
  renderStars,
  showToast,
  statusBadge,
  store
} from '../api.js';
import { openCreateDealModal } from './profile.js';
import { renderLoginVerificationPanel } from './loginCodePanel.js';

export async function renderDealsList(container, navigate) {
  if (!store.user) {
    navigate('/login?next=%2Fdeals');
    return;
  }

  container.innerHTML = `<div class="container page-wrap"><p class="muted">Loading deals...</p></div>`;
  const { deals } = await apiFetch('/api/deals');

  container.innerHTML = `
    <div class="container page-wrap">
      <div class="page-title-row">
        <div>
          <h2 style="margin-bottom:4px;">Escrow Deals</h2>
          <p class="muted" style="margin:0;">Track payments, credential handovers, and completed deals.</p>
        </div>
        <button type="button" class="btn btn-primary" id="new-deal-top-btn">+ Start New Escrow Deal</button>
      </div>

      ${
        deals.length === 0
          ? `<div class="card"><p class="muted" style="margin:0;">No deals yet. Search a trader by @username and start an escrow deal.</p></div>`
          : `<div class="card">
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Deal Code</th>
                      <th>Platform &amp; Account</th>
                      <th>Buyer</th>
                      <th>Seller</th>
                      <th>Agreed Price</th>
                      <th>Fee (Buyer Pays)</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${deals
                      .map(
                        (d) => `
                      <tr>
                        <td><strong>${esc(d.deal_code)}</strong></td>
                        <td><span class="badge badge-blue" style="margin-right:4px;">${esc(d.platform || 'Instagram')}</span> ${esc(d.ig_handle)}</td>
                        <td>@${esc(d.buyer_username)}</td>
                        <td>@${esc(d.seller_username)}</td>
                        <td>${fmtUsd(d.agreed_price_usd)}</td>
                        <td>${fmtUsd(d.fee_amount_usd)} (${esc(d.fee_percent)}%)</td>
                        <td>${statusBadge(d.status)}</td>
                        <td><a href="/deals/${d.id}" data-link="/deals/${d.id}" class="btn btn-outline btn-sm">Open Room</a></td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>`
      }
    </div>
  `;

  document.getElementById('new-deal-top-btn').addEventListener('click', () => {
    openCreateDealModal('', navigate);
  });
}

const STEPS = [
  ['awaiting_payment', '1. Buyer Pays Admin'],
  ['payment_received', '2. Payment Received'],
  ['credentials_submitted', '3. Creds Submitted'],
  ['credentials_released', '4. Access Released'],
  ['completed', '5. Completed & Credited']
];

export async function renderDealRoom(container, dealId, navigate) {
  if (!store.user) {
    navigate(`/login?next=${encodeURIComponent('/deals/' + dealId)}`);
    return () => {};
  }

  let activeTab = null;
  let draftText = '';

  function renderBubble(msgBox, m) {
    if (!msgBox || msgBox.querySelector(`[data-msg-id="${m.id}"]`)) return;
    const div = document.createElement('div');
    div.dataset.msgId = String(m.id);
    div.className = `msg-bubble ${m.isSystem ? 'system' : m.senderId === store.user.id ? 'mine' : ''}`;
    div.innerHTML = m.isSystem
      ? `<div>${esc(m.body)}</div><div class="muted" style="font-size:.72rem;margin-top:4px;">${fmtDate(m.createdAt)}</div>`
      : `<div class="msg-meta">@${esc(m.senderUsername)} ${
          m.senderRole === 'admin' ? '(Admin)' : ''
        } &middot; ${fmtDate(m.createdAt)}</div><div>${esc(m.body)}</div>`;
    msgBox.appendChild(div);
    msgBox.scrollTop = msgBox.scrollHeight;
  }

  async function loadAndRender() {
    const existingInput = document.getElementById('deal-msg-input');
    if (existingInput) {
      draftText = existingInput.value;
    }

    const data = await apiFetch(`/api/deals/${dealId}`);
    const {
      deal,
      roomMessages,
      paymentMessages,
      sellerMessages,
      canSeePaymentChat,
      canSeeSellerChat,
      loginVerification,
      credentials,
      reviews,
      paymentInstructions
    } = data;

    const isBuyer = store.user.id === deal.buyer_id;
    const isSeller = store.user.id === deal.seller_id;
    const isAdmin = store.user.role === 'admin';
    const currentStepIdx = STEPS.findIndex(([key]) => key === deal.status);
    const myReview = reviews.find((r) => r.reviewer_id === store.user.id);

    if (activeTab === null) {
      activeTab = isBuyer && deal.status === 'awaiting_payment' ? 'payment' : 'room';
    }

    container.innerHTML = `
      <div class="container page-wrap">
        <div class="page-title-row">
          <div>
            <a href="/deals" data-link="/deals" class="link-btn" style="display:inline-block;margin-bottom:4px;">&larr; Back to Deals</a>
            <h2 style="margin-bottom:4px;">Escrow Deal ${esc(deal.deal_code)} &middot; <span class="badge badge-blue">${esc(deal.platform || 'Instagram')}</span> ${esc(deal.ig_handle)}</h2>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              ${statusBadge(deal.status)}
              <span class="muted" style="font-size:.86rem;">
                Buyer: <a href="/u/${esc(deal.buyer_username)}" data-link="/u/${esc(deal.buyer_username)}" style="color:var(--blue-primary);font-weight:600;">@${esc(deal.buyer_username)}</a>
                &middot;
                Seller: <a href="/u/${esc(deal.seller_username)}" data-link="/u/${esc(deal.seller_username)}" style="color:var(--blue-primary);font-weight:600;">@${esc(deal.seller_username)}</a>
              </span>
            </div>
          </div>
          ${
            !['completed', 'cancelled_refunded', 'disputed'].includes(deal.status)
              ? `<button type="button" class="btn btn-outline btn-sm" id="open-dispute-btn">Open Dispute</button>`
              : ''
          }
        </div>

        <!-- Stepper -->
        <div class="stepper">
          ${STEPS.map(([key, label], idx) => {
            let cls = 'step-pill';
            if (deal.status === 'completed' || (currentStepIdx > idx && currentStepIdx !== -1)) cls += ' done';
            else if (currentStepIdx === idx) cls += ' current';
            return `<div class="${cls}">${esc(label)}</div>`;
          }).join('')}
        </div>

        <!-- Financial Breakdown -->
        <div class="grid-4" style="margin-bottom:18px;">
          <div class="card">
            <div class="muted" style="font-size:.78rem;">Agreed Account Price</div>
            <div style="font-size:1.3rem;font-weight:800;">${fmtUsd(deal.agreed_price_usd)}</div>
          </div>
          <div class="card">
            <div class="muted" style="font-size:.78rem;">Escrow Fee (${esc(deal.fee_percent)}% — Paid by Buyer)</div>
            <div style="font-size:1.3rem;font-weight:800;color:var(--blue-primary);">${fmtUsd(deal.fee_amount_usd)}</div>
          </div>
          <div class="card">
            <div class="muted" style="font-size:.78rem;">Total Buyer Pays Admin</div>
            <div style="font-size:1.3rem;font-weight:800;">${fmtUsd(deal.buyer_total_usd)}</div>
          </div>
          <div class="card">
            <div class="muted" style="font-size:.78rem;">Seller Balance Payout (100%)</div>
            <div style="font-size:1.3rem;font-weight:800;color:var(--success);">${fmtUsd(deal.seller_payout_usd)}</div>
          </div>
        </div>

        <!-- Seller Fee Notice -->
        ${
          isSeller
            ? `<div class="alert alert-info">
                <strong>Fee Protection Notice:</strong> Buyer (@${esc(deal.buyer_username)}) is paying the
                <strong>${esc(deal.fee_percent)}% escrow fee</strong>. You will receive <strong>100% (${fmtUsd(deal.seller_payout_usd)})</strong> in your Balance once the deal completes.
              </div>`
            : ''
        }

        <!-- Role-Specific Action Banners -->
        ${
          isBuyer && deal.status === 'awaiting_payment'
            ? `<div class="alert alert-warning">
                <strong>Action Required (Buyer):</strong> Message the Escrow Admin in the <strong>Payment Chat with Admin</strong> tab below to pay <strong>${fmtUsd(deal.buyer_total_usd)}</strong> manually.
                <div style="margin-top:4px;font-size:.84rem;">${esc(paymentInstructions)}</div>
              </div>`
            : ''
        }

        ${
          isSeller && deal.status === 'payment_received'
            ? `<div class="alert alert-success" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
                <div>
                  <strong>Payment Received by Admin!</strong> Buyer paid ${fmtUsd(deal.buyer_total_usd)} (including the ${esc(deal.fee_percent)}% escrow fee).
                  Proceed to transfer the ${esc(deal.platform || 'social media')} account credentials.
                </div>
                <a href="/transfer/${deal.id}" data-link="/transfer/${deal.id}" class="btn btn-primary">
                  Proceed to Transfer Account &rarr;
                </a>
              </div>`
            : ''
        }

        ${
          deal.status === 'disputed'
            ? `<div class="alert alert-danger">
                <strong>Deal Disputed:</strong> ${esc(deal.dispute_reason)}
                <div style="font-size:.84rem;margin-top:4px;">Escrow Admin will review in chat and either complete the trade or manually refund the buyer in chat.</div>
              </div>`
            : ''
        }

        ${
          deal.status === 'cancelled_refunded'
            ? `<div class="alert alert-info">
                <strong>Cancelled / Refunded Manually in Chat:</strong> ${esc(deal.admin_resolution_note || 'Handled by Escrow Admin.')}
              </div>`
            : ''
        }

        <!-- Admin Inline Controls -->
        ${
          isAdmin
            ? `<div class="card" style="margin-bottom:18px;border-color:var(--blue-primary);background:#F8FBFF;">
                <h4 style="margin-bottom:10px;">Escrow Admin Controls</h4>
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                  ${
                    deal.status === 'awaiting_payment'
                      ? `<button type="button" class="btn btn-primary btn-sm" id="adm-confirm-pay-btn">Confirm Payment Received &amp; Notify Seller</button>`
                      : ''
                  }
                  ${
                    deal.status === 'credentials_submitted'
                      ? `<button type="button" class="btn btn-success btn-sm" id="adm-release-btn">Verify &amp; Release Credentials to Buyer</button>`
                      : ''
                  }
                  ${
                    !['completed', 'cancelled_refunded'].includes(deal.status)
                      ? `
                        <button type="button" class="btn btn-outline btn-sm" id="adm-complete-btn">Force Complete &amp; Credit Seller</button>
                        <button type="button" class="btn btn-danger btn-sm" id="adm-refund-btn">Cancel &amp; Mark Refunded Manually in Chat</button>
                      `
                      : ''
                  }
                </div>
              </div>`
            : ''
        }

        <!-- Live Login Verification Code Panel (Admin & Seller Private) -->
        <div id="deal-login-code-mount"></div>

        <!-- Credentials Vault Card (when submitted & viewable) -->
        ${
          credentials
            ? `<div class="card" style="margin-bottom:18px;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
                  <div>
                    <h3 style="margin:0;">Encrypted Account Credentials</h3>
                    <div class="muted" style="font-size:.82rem;">AES-256-GCM encrypted on this device</div>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-outline btn-sm" id="toggle-creds-btn">Reveal Passwords</button>
                    ${
                      isBuyer && deal.status === 'credentials_released'
                        ? `<button type="button" class="btn btn-success btn-sm" id="buyer-confirm-btn">Confirm Account Received &amp; Complete Deal</button>`
                        : ''
                    }
                  </div>
                </div>
                <div class="grid-2" style="font-size:.9rem;">
                  <div><strong>Account Handle / URL:</strong> <span class="mono">${esc(credentials.igHandle)}</span></div>
                  <div><strong>Account Password:</strong> <span class="mono cred-secret" data-secret="${esc(credentials.igPassword)}">••••••••••</span></div>
                  <div><strong>Linked Email:</strong> <span class="mono">${esc(credentials.originalEmail || 'Not provided (optional)')}</span></div>
                  <div><strong>Email Password:</strong> ${
                    credentials.emailPassword
                      ? `<span class="mono cred-secret" data-secret="${esc(credentials.emailPassword)}">••••••••••</span>`
                      : '<span class="muted">Not provided (optional)</span>'
                  }</div>
                  <div><strong>2FA / Backup Codes:</strong> ${
                    credentials.twoFaCodes
                      ? `<span class="mono cred-secret" data-secret="${esc(credentials.twoFaCodes)}">••••••••••</span>`
                      : '<span class="muted">Not provided (optional)</span>'
                  }</div>
                  <div><strong>Recovery Notes:</strong> ${esc(credentials.recoveryNotes || '—')}</div>
                </div>
              </div>`
            : ''
        }

        <!-- Chat Panel -->
        <div class="card" style="padding:0;overflow:hidden;margin-bottom:18px;">
          <div class="chat-header">
            <div class="tabs" style="margin:0;">
              <button type="button" class="tab-btn ${activeTab === 'room' ? 'active' : ''}" id="tab-deal-room">
                Group Chat (All 3)
              </button>
              ${
                canSeePaymentChat
                  ? `<button type="button" class="tab-btn ${activeTab === 'payment' ? 'active' : ''}" id="tab-deal-payment">
                      ${isAdmin ? 'Buyer ↔ Admin (Private)' : 'Private Chat with Admin'}
                    </button>`
                  : ''
              }
              ${
                canSeeSellerChat
                  ? `<button type="button" class="tab-btn ${activeTab === 'seller' ? 'active' : ''}" id="tab-deal-seller">
                      ${isAdmin ? 'Seller ↔ Admin (Private)' : 'Private Chat with Admin'}
                    </button>`
                  : ''
              }
            </div>
            ${deal.notes ? `<span class="muted" style="font-size:.82rem;">Notes: ${esc(deal.notes)}</span>` : ''}
          </div>

          <div class="chat-messages" id="deal-chat-messages"></div>

          <form class="chat-compose" id="deal-chat-form">
            <input type="text" class="form-control" id="deal-msg-input" value="${esc(draftText)}" placeholder="${
              activeTab === 'payment'
                ? 'Message Escrow Admin privately (Buyer ↔ Admin)...'
                : activeTab === 'seller'
                  ? 'Message Escrow Admin privately (Seller ↔ Admin)...'
                  : 'Message Buyer, Seller & Admin in Group Chat...'
            }" autocomplete="off" required />
            <button type="submit" class="btn btn-primary">Send</button>
          </form>
        </div>

        <!-- Reviews Section after completion -->
        ${
          deal.status === 'completed'
            ? `<div class="card">
                <h3>Verified Deal Reviews</h3>
                ${
                  !myReview && (isBuyer || isSeller)
                    ? `<form id="deal-review-form" style="margin-bottom:18px;padding-bottom:18px;border-bottom:1px solid var(--ice-bg);">
                        <div class="grid-2">
                          <div class="form-group">
                            <label class="form-label">Rate Your Counterparty (@${esc(isBuyer ? deal.seller_username : deal.buyer_username)})</label>
                            <select class="form-control" id="rev-rating">
                              <option value="5">5 Stars — Excellent</option>
                              <option value="4">4 Stars — Good</option>
                              <option value="3">3 Stars — Okay</option>
                              <option value="2">2 Stars — Poor</option>
                              <option value="1">1 Star — Bad</option>
                            </select>
                          </div>
                          <div class="form-group">
                            <label class="form-label">Review Comment</label>
                            <input type="text" class="form-control" id="rev-comment" placeholder="Share how smooth the trade was..." required />
                          </div>
                        </div>
                        <button type="submit" class="btn btn-primary btn-sm">Submit Verified Review</button>
                      </form>`
                    : ''
                }
                ${
                  reviews.length === 0
                    ? `<p class="muted" style="margin:0;">No reviews posted for this deal yet.</p>`
                    : reviews
                        .map(
                          (r) => `
                      <div style="padding:8px 0;border-bottom:1px solid var(--ice-bg);">
                        <strong>@${esc(r.reviewer_username)} (${esc(r.reviewer_role)})</strong>
                        <span class="stars" style="margin-left:8px;">${renderStars(r.rating)}</span>
                        <p style="margin:4px 0 0;font-size:.9rem;">${esc(r.comment)}</p>
                      </div>
                    `
                        )
                        .join('')
                }
              </div>`
            : ''
        }
      </div>
    `;

    const msgBox = document.getElementById('deal-chat-messages');
    const msgsToShow =
      activeTab === 'payment'
        ? paymentMessages
        : activeTab === 'seller'
          ? sellerMessages
          : roomMessages;
    msgsToShow.forEach((m) => renderBubble(msgBox, m));

    document.getElementById('tab-deal-room').addEventListener('click', () => {
      activeTab = 'room';
      loadAndRender();
    });

    const payTab = document.getElementById('tab-deal-payment');
    if (payTab) {
      payTab.addEventListener('click', () => {
        activeTab = 'payment';
        loadAndRender();
      });
    }

    const sellerTab = document.getElementById('tab-deal-seller');
    if (sellerTab) {
      sellerTab.addEventListener('click', () => {
        activeTab = 'seller';
        loadAndRender();
      });
    }

    document.getElementById('deal-chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('deal-msg-input');
      const body = input.value.trim();
      if (!body) return;
      input.value = '';
      draftText = '';
      try {
        const { message } = await apiFetch(`/api/deals/${dealId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ channel: activeTab, body })
        });
        renderBubble(document.getElementById('deal-chat-messages'), message);
      } catch (err) {
        showToast('Message failed', err.message);
      }
    });

    renderLoginVerificationPanel(document.getElementById('deal-login-code-mount'), {
      deal,
      loginVerification,
      isAdmin,
      isSeller,
      onRefresh: loadAndRender
    });

    const revealBtn = document.getElementById('toggle-creds-btn');
    if (revealBtn) {
      let revealed = false;
      revealBtn.addEventListener('click', () => {
        revealed = !revealed;
        document.querySelectorAll('.cred-secret').forEach((el) => {
          el.textContent = revealed ? el.dataset.secret : '••••••••••';
        });
        revealBtn.textContent = revealed ? 'Hide Passwords' : 'Reveal Passwords';
      });
    }

    const buyerConfirmBtn = document.getElementById('buyer-confirm-btn');
    if (buyerConfirmBtn) {
      buyerConfirmBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/deals/${dealId}/confirm-access`, { method: 'POST' });
          showToast('Deal Completed!', 'Seller balance has been credited.');
          await loadAndRender();
        } catch (err) {
          showToast('Error', err.message);
        }
      });
    }

    const disputeBtn = document.getElementById('open-dispute-btn');
    if (disputeBtn) {
      disputeBtn.addEventListener('click', () => {
        openModal(
          `Open Dispute on ${deal.deal_code}`,
          `
            <p class="muted" style="font-size:.88rem;">Escrow Admin will review your dispute and either resolve the handover or manually refund the buyer in chat.</p>
            <form id="dispute-form">
              <div class="form-group">
                <label class="form-label">Dispute Reason</label>
                <textarea class="form-control" id="dispute-reason" required placeholder="Describe the issue clearly..."></textarea>
              </div>
              <button type="submit" class="btn btn-danger" style="width:100%;">Submit Dispute</button>
            </form>
          `,
          (close) => {
            document.getElementById('dispute-form').addEventListener('submit', async (e) => {
              e.preventDefault();
              await apiFetch(`/api/deals/${dealId}/dispute`, {
                method: 'POST',
                body: JSON.stringify({ reason: document.getElementById('dispute-reason').value })
              });
              close();
              showToast('Dispute Opened', 'Escrow Admin has been notified.');
              await loadAndRender();
            });
          }
        );
      });
    }

    const reviewForm = document.getElementById('deal-review-form');
    if (reviewForm) {
      reviewForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiFetch(`/api/deals/${dealId}/review`, {
            method: 'POST',
            body: JSON.stringify({
              rating: Number(document.getElementById('rev-rating').value),
              comment: document.getElementById('rev-comment').value
            })
          });
          showToast('Review Submitted!', 'Thank you for rating this trade.');
          await loadAndRender();
        } catch (err) {
          showToast('Review error', err.message);
        }
      });
    }

    // Admin actions inside deal room
    const admPay = document.getElementById('adm-confirm-pay-btn');
    if (admPay) {
      admPay.addEventListener('click', async () => {
        await apiFetch(`/api/admin/deals/${dealId}/confirm-payment`, { method: 'POST' });
        showToast('Payment Confirmed!', 'Seller received the Transfer Account notification.');
        await loadAndRender();
      });
    }

    const admRel = document.getElementById('adm-release-btn');
    if (admRel) {
      admRel.addEventListener('click', async () => {
        await apiFetch(`/api/admin/deals/${dealId}/release-credentials`, { method: 'POST' });
        showToast('Access Released!', 'Buyer can now view the Instagram credentials.');
        await loadAndRender();
      });
    }

    const admComp = document.getElementById('adm-complete-btn');
    if (admComp) {
      admComp.addEventListener('click', async () => {
        await apiFetch(`/api/admin/deals/${dealId}/complete`, { method: 'POST', body: JSON.stringify({}) });
        showToast('Deal Completed!', 'Seller balance credited.');
        await loadAndRender();
      });
    }

    const admRef = document.getElementById('adm-refund-btn');
    if (admRef) {
      admRef.addEventListener('click', () => {
        openModal(
          'Cancel & Mark Refunded Manually in Chat',
          `
            <form id="refund-note-form">
              <div class="form-group">
                <label class="form-label">Refund Note (visible in Deal Room)</label>
                <input type="text" class="form-control" id="refund-note-input" value="Manual refund sent directly to buyer in chat." required />
              </div>
              <button type="submit" class="btn btn-danger" style="width:100%;">Confirm Cancel &amp; Refunded</button>
            </form>
          `,
          (close) => {
            document.getElementById('refund-note-form').addEventListener('submit', async (e) => {
              e.preventDefault();
              await apiFetch(`/api/admin/deals/${dealId}/cancel-refund`, {
                method: 'POST',
                body: JSON.stringify({ note: document.getElementById('refund-note-input').value })
              });
              close();
              showToast('Deal Cancelled', 'Marked as manually refunded in chat.');
              await loadAndRender();
            });
          }
        );
      });
    }
  }

  await loadAndRender();

  return (event, data) => {
    if (event === 'deal_message' && Number(data.threadId) === Number(dealId)) {
      const expectedThreadType =
        activeTab === 'payment'
          ? 'deal_payment'
          : activeTab === 'seller'
            ? 'deal_seller'
            : 'deal_room';
      if (data.threadType === expectedThreadType) {
        renderBubble(document.getElementById('deal-chat-messages'), data);
      }
      return;
    }
    if (
      (event === 'deal_updated' && Number(data.id) === Number(dealId)) ||
      (event === 'login_code_updated' && Number(data.dealId) === Number(dealId))
    ) {
      loadAndRender();
    }
  };
}
