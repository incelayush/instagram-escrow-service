import { apiFetch, esc, fmtUsd, showToast, store } from '../api.js';
import { renderLoginVerificationPanel } from './loginCodePanel.js';

export async function renderTransferPage(container, dealId, navigate) {
  if (!store.user) {
    navigate(`/login?next=${encodeURIComponent('/transfer/' + dealId)}`);
    return () => {};
  }

  async function loadAndRender() {
    const { deal, credentials, loginVerification } = await apiFetch(`/api/deals/${dealId}`);
    const platform = deal.platform || 'Social Media';
    const isSeller = store.user.id === deal.seller_id;
    const isAdmin = store.user.role === 'admin';

    if (!isSeller && !isAdmin) {
      container.innerHTML = `
        <div class="container page-wrap" style="max-width:600px;">
          <div class="alert alert-danger">Only the seller (@${esc(deal.seller_username)}) can submit credentials for this deal.</div>
          <a href="/deals/${deal.id}" data-link="/deals/${deal.id}" class="btn btn-primary">Return to Deal Room</a>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="container page-wrap" style="max-width:660px;">
        <a href="/deals/${deal.id}" data-link="/deals/${deal.id}" class="link-btn" style="display:inline-block;margin-bottom:8px;">&larr; Back to Deal Room ${esc(deal.deal_code)}</a>

        <div id="transfer-live-code-mount"></div>

        <div class="card">
          <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <span class="badge badge-green">Payment Received by Admin</span>
            <span class="badge badge-blue">${esc(platform)}</span>
          </div>
          <h2 style="margin-bottom:6px;">Transfer ${esc(platform)} Account Credentials</h2>
          <p class="muted" style="margin-top:0;">
            Deal <strong>${esc(deal.deal_code)}</strong> for <strong>${esc(deal.ig_handle)}</strong> &middot; Buyer: <strong>@${esc(deal.buyer_username)}</strong>
          </p>

          <div class="alert alert-info">
            <strong>Escrow Guarantee:</strong> Admin has confirmed receiving <strong>${fmtUsd(deal.buyer_total_usd)}</strong> from the buyer.
            Buyer is paying the <strong>${esc(deal.fee_percent)}% escrow fee</strong>, so <strong>${fmtUsd(deal.seller_payout_usd)} (100%)</strong> will be added to your Balance once Admin verifies &amp; buyer confirms access.
            Your credentials are encrypted with <strong>AES-256-GCM</strong> on our local device.
          </div>

          <div id="transfer-err" class="alert alert-danger hidden"></div>

          <form id="transfer-creds-form">
            <div class="form-group">
              <label class="form-label">${esc(platform)} Account Handle / Channel URL *</label>
              <input type="text" class="form-control" id="tr-ig-handle" value="${esc(credentials?.igHandle || deal.ig_handle)}" required />
            </div>
            <div class="form-group">
              <label class="form-label">Account Login Password *</label>
              <input type="text" class="form-control mono" id="tr-ig-pass" value="${esc(credentials?.igPassword || '')}" placeholder="Enter current login password" required />
            </div>
            <div class="form-group">
              <label class="form-label">Original / Linked Email Address (Optional)</label>
              <input type="email" class="form-control" id="tr-email" value="${esc(credentials?.originalEmail || '')}" placeholder="Optional — leave blank if login code only" />
            </div>
            <div class="form-group">
              <label class="form-label">Linked Email Password (Optional)</label>
              <input type="text" class="form-control mono" id="tr-email-pass" value="${esc(credentials?.emailPassword || '')}" placeholder="Optional" />
            </div>
            <div class="form-group">
              <label class="form-label">2FA Status / Backup Recovery Codes (Optional)</label>
              <input type="text" class="form-control mono" id="tr-2fa" value="${esc(credentials?.twoFaCodes || '')}" placeholder="Optional — leave blank if using Admin's live login code above" />
            </div>
            <div class="form-group">
              <label class="form-label">Recovery / Handover Notes (Optional)</label>
              <textarea class="form-control" id="tr-notes" placeholder="Any extra notes for Admin & Buyer...">${esc(credentials?.recoveryNotes || '')}</textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-block">
              ${credentials ? 'Update Encrypted Credentials' : 'Encrypt & Submit Credentials to Escrow Admin'}
            </button>
          </form>
        </div>
      </div>
    `;

    renderLoginVerificationPanel(document.getElementById('transfer-live-code-mount'), {
      deal,
      loginVerification,
      isAdmin,
      isSeller,
      onRefresh: loadAndRender
    });

    document.getElementById('transfer-creds-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('transfer-err');
      errBox.classList.add('hidden');
      try {
        await apiFetch(`/api/deals/${dealId}/submit-credentials`, {
          method: 'POST',
          body: JSON.stringify({
            igHandle: document.getElementById('tr-ig-handle').value,
            igPassword: document.getElementById('tr-ig-pass').value,
            originalEmail: document.getElementById('tr-email').value,
            emailPassword: document.getElementById('tr-email-pass').value,
            twoFaCodes: document.getElementById('tr-2fa').value,
            recoveryNotes: document.getElementById('tr-notes').value
          })
        });
        showToast(
          'Credentials Submitted!',
          'Stay on this page or open the Deal Room to enter Admin’s live verification code if prompted.'
        );
        await loadAndRender();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
  }

  await loadAndRender();

  return (event, data) => {
    if (
      (event === 'login_code_updated' && Number(data?.dealId) === Number(dealId)) ||
      (event === 'deal_updated' && Number(data?.id) === Number(dealId))
    ) {
      loadAndRender();
    }
  };
}
