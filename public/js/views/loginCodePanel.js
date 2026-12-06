import { apiFetch, esc, fmtDate, showToast } from '../api.js';

/**
 * Shared Live Login Verification Code panel (Admin ↔ Seller private; never shown to Buyer).
 */
export function renderLoginVerificationPanel(mountEl, { deal, loginVerification, isAdmin, isSeller, onRefresh }) {
  if (!mountEl || (!isAdmin && !isSeller)) return;

  const lv = loginVerification || {};
  const adminCode = lv.adminLoginCode || '';
  const adminNote = lv.adminLoginNote || '';
  const sellerStatus = lv.sellerCodeStatus || '';
  const sellerOtp = lv.sellerOtpCode || '';

  mountEl.innerHTML = `
    <div class="card live-code-card" style="margin-bottom:18px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <div>
          <h3 style="margin:0;">Live Login Verification Code</h3>
          <div class="muted" style="font-size:.82rem;">
            Private between Escrow Admin &amp; Seller (${esc(deal.platform || 'Social')} login challenge / OTP exchange)
          </div>
        </div>
        <span class="badge badge-blue">Private: Admin &harr; Seller Only</span>
      </div>

      ${
        isAdmin
          ? `
            <form id="lv-admin-form" style="margin-bottom:14px;">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Code Reflected During Login (for Seller to Enter)</label>
                  <input type="text" class="form-control mono" id="lv-admin-code-input" value="${esc(adminCode)}" placeholder="e.g. 482910" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Instruction for Seller (Optional)</label>
                  <input type="text" class="form-control" id="lv-admin-note-input" value="${esc(adminNote)}" placeholder="e.g. Enter this code in your Instagram login prompt" />
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary btn-sm">Send Code to Seller</button>
                ${
                  adminCode
                    ? `<button type="button" class="btn btn-outline btn-sm" id="lv-admin-clear-btn">Clear Code</button>`
                    : ''
                }
              </div>
            </form>

            ${
              adminCode
                ? `<div class="alert alert-info" style="margin-bottom:10px;">
                    <strong>Active Code Shown to Seller:</strong>
                    <span class="mono" style="font-size:1.1rem;font-weight:800;margin-left:6px;">${esc(adminCode)}</span>
                    ${lv.adminCodeUpdatedAt ? `<span class="muted" style="font-size:.78rem;margin-left:8px;">(${fmtDate(lv.adminCodeUpdatedAt)})</span>` : ''}
                  </div>`
                : ''
            }

            ${
              sellerStatus === 'approved'
                ? `<div class="alert alert-success" style="margin:0;">
                    <strong>Seller Confirmed:</strong> @${esc(deal.seller_username)} clicked <em>"I Entered / Approved It"</em> (${fmtDate(lv.sellerCodeUpdatedAt)}).
                  </div>`
                : sellerStatus === 'otp_sent'
                  ? `<div class="alert alert-warning" style="margin:0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                      <div>
                        <strong>Seller Sent OTP Back to Admin:</strong>
                        <span class="mono" style="font-size:1.15rem;font-weight:800;margin-left:6px;">${esc(sellerOtp)}</span>
                      </div>
                      <button type="button" class="btn btn-outline btn-sm" id="lv-copy-seller-otp">Copy OTP</button>
                    </div>`
                  : `<div class="muted" style="font-size:.84rem;">Waiting for Seller confirmation or OTP reply.</div>`
            }
          `
          : `
            ${
              adminCode
                ? `<div class="live-code-hero">
                    <div style="font-size:.82rem;opacity:.9;margin-bottom:4px;">ADMIN LOGIN CODE — TYPE THIS IN YOUR ${esc((deal.platform || 'INSTAGRAM').toUpperCase())} APP</div>
                    <div class="live-code-digits mono">${esc(adminCode)}</div>
                    ${adminNote ? `<div style="margin-top:6px;font-size:.9rem;">${esc(adminNote)}</div>` : ''}
                    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px;">
                      <button type="button" class="btn btn-white btn-sm" id="lv-copy-admin-code">Copy Code</button>
                      <button type="button" class="btn btn-success btn-sm" id="lv-seller-approve-btn">I Entered / Approved It</button>
                    </div>
                  </div>`
                : `<div class="alert alert-info" style="margin-bottom:14px;">
                    <strong>Waiting for Admin Login:</strong> Once you submit your handle &amp; password, Admin will try logging in.
                    If ${esc(deal.platform || 'Instagram')} shows Admin a verification code for you to enter, it will appear right here automatically.
                  </div>`
            }

            ${
              sellerStatus === 'approved'
                ? `<div class="alert alert-success" style="margin-bottom:14px;">
                    You confirmed that you entered/approved Admin's login code (${fmtDate(lv.sellerCodeUpdatedAt)}).
                  </div>`
                : ''
            }

            <form id="lv-seller-otp-form" style="padding-top:12px;border-top:1px solid var(--border-soft);">
              <label class="form-label">Did ${esc(deal.platform || 'Instagram')} send an OTP code to your phone/email instead? Send it to Admin:</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <input type="text" class="form-control mono" id="lv-seller-otp-input" style="flex:1;min-width:180px;" placeholder="Enter 6-digit OTP you received..." value="${esc(sellerOtp)}" required />
                <button type="submit" class="btn btn-outline btn-sm">Send OTP to Admin</button>
              </div>
            </form>
          `
      }
    </div>
  `;

  if (isAdmin) {
    document.getElementById('lv-admin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiFetch(`/api/admin/deals/${deal.id}/login-code`, {
        method: 'POST',
        body: JSON.stringify({
          code: document.getElementById('lv-admin-code-input').value,
          note: document.getElementById('lv-admin-note-input').value
        })
      });
      showToast('Code Sent to Seller!', 'Seller was notified and sees the code live.');
      if (onRefresh) await onRefresh();
    });

    const clr = document.getElementById('lv-admin-clear-btn');
    if (clr) {
      clr.addEventListener('click', async () => {
        await apiFetch(`/api/admin/deals/${deal.id}/login-code`, {
          method: 'POST',
          body: JSON.stringify({ clear: true })
        });
        showToast('Verification code cleared');
        if (onRefresh) await onRefresh();
      });
    }

    const copyOtpBtn = document.getElementById('lv-copy-seller-otp');
    if (copyOtpBtn) {
      copyOtpBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(sellerOtp);
        showToast('OTP Copied', sellerOtp);
      });
    }
  } else {
    const copyAdminBtn = document.getElementById('lv-copy-admin-code');
    if (copyAdminBtn) {
      copyAdminBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(adminCode);
        showToast('Code Copied', adminCode);
      });
    }

    const appBtn = document.getElementById('lv-seller-approve-btn');
    if (appBtn) {
      appBtn.addEventListener('click', async () => {
        await apiFetch(`/api/deals/${deal.id}/confirm-login-code`, {
          method: 'POST',
          body: JSON.stringify({ action: 'approved' })
        });
        showToast('Admin Notified!', 'Admin can proceed with logging in.');
        if (onRefresh) await onRefresh();
      });
    }

    document.getElementById('lv-seller-otp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const otpCode = document.getElementById('lv-seller-otp-input').value.trim();
      if (!otpCode) return;
      await apiFetch(`/api/deals/${deal.id}/confirm-login-code`, {
        method: 'POST',
        body: JSON.stringify({ action: 'otp', otpCode })
      });
      showToast('OTP Sent to Admin!', 'Admin received your verification code.');
      if (onRefresh) await onRefresh();
    });
  }
}
