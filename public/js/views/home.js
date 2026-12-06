import { apiFetch, esc, fmtUsd, renderStars, store } from '../api.js';

export async function renderHome(container) {
  container.innerHTML = `<div class="container page-wrap"><p class="muted">Loading Transferly...</p></div>`;

  const data = await apiFetch('/api/public/home');
  const { settings, stats, reviews } = data;
  store.brandName = settings.brand_name || store.brandName;
  store.supportedPlatforms = settings.supported_platforms || store.supportedPlatforms;
  store.footerTagline = settings.footer_tagline || store.footerTagline;

  const platforms = String(settings.supported_platforms || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  container.innerHTML = `
    <section class="hero">
      <div class="hero-dots-left"></div>
      <div class="hero-dots-right"></div>
      <div class="container hero-inner">
        <h1>${esc(settings.hero_headline)}</h1>
        <p>${esc(settings.hero_subheadline)}</p>
        <div class="hero-cta-row">
          <a href="${store.user ? '/messages' : '/signup'}" data-link="${store.user ? '/messages' : '/signup'}" class="btn btn-white">
            ${store.user ? 'Open Escrow Messages' : 'Sign Up Free'}
          </a>
          <a href="/search" data-link="/search" class="btn btn-mid">
            Search Trader @username
          </a>
        </div>

        <div class="hero-preview-card">
          <div class="preview-top-bar">
            <span><strong>${esc(settings.brand_name)}</strong> &middot; Live Middleman Desk</span>
            <span class="preview-pill">Buyer Pays ${esc(settings.escrow_fee_percent)}% Escrow Fee</span>
          </div>
          <div class="preview-grid">
            <div>
              <h3 style="margin-bottom:8px;font-size:1.35rem;">How We Protect Every Social Account Trade</h3>
              <p style="margin:0 0 12px;color:#CBD5E1;font-size:0.92rem;">
                You never send account passwords before payment, and you never pay a stranger blindly.
                Our middleman holds funds manually in chat and verifies account + email access before release.
              </p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${platforms
                  .map(
                    (p) =>
                      `<span style="background:rgba(62,127,233,0.22);border:1px solid rgba(146,178,220,0.3);color:#EFF8F8;font-size:.74rem;padding:3px 9px;border-radius:999px;">${esc(p)}</span>`
                  )
                  .join('')}
              </div>
            </div>
            <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(146,178,220,0.22);border-radius:10px;padding:14px;">
              <div style="font-size:0.8rem;color:#92B2DC;margin-bottom:6px;">VERIFIED ESCROW FLOW</div>
              <div style="font-size:0.88rem;line-height:1.7;">
                1. Connect via <strong>@username</strong> &amp; chat<br/>
                2. Buyer pays Escrow Admin in chat<br/>
                3. Seller notified &rarr; submits encrypted creds<br/>
                4. Admin releases account &amp; credits Balance
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="stats-strip">
      <div class="container stats-grid">
        <div>
          <div class="stat-value">${stats.completedDeals}</div>
          <div class="stat-label">Completed Escrow Deals</div>
        </div>
        <div>
          <div class="stat-value">${fmtUsd(stats.protectedVolumeUsd)}</div>
          <div class="stat-label">Protected Trade Volume</div>
        </div>
        <div>
          <div class="stat-value">${stats.verifiedTraders}</div>
          <div class="stat-label">Registered Traders</div>
        </div>
        <div>
          <div class="stat-value">${stats.averageRating} &#9733;</div>
          <div class="stat-label">Verified Trader Rating</div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-header">
          <h2>${esc(settings.what_we_do_title)}</h2>
          <p>${esc(settings.what_we_do_subtitle)}</p>
        </div>

        <div class="grid-4">
          <div class="card">
            <div class="step-badge">1</div>
            <h4>${esc(settings.step1_title)}</h4>
            <p class="muted" style="font-size:.9rem;margin:0;">${esc(settings.step1_body)}</p>
          </div>
          <div class="card">
            <div class="step-badge">2</div>
            <h4>${esc(settings.step2_title)}</h4>
            <p class="muted" style="font-size:.9rem;margin:0;">${esc(settings.step2_body)}</p>
          </div>
          <div class="card">
            <div class="step-badge">3</div>
            <h4>${esc(settings.step3_title)}</h4>
            <p class="muted" style="font-size:.9rem;margin:0;">${esc(settings.step3_body)}</p>
          </div>
          <div class="card">
            <div class="step-badge">4</div>
            <h4>${esc(settings.step4_title)}</h4>
            <p class="muted" style="font-size:.9rem;margin:0;">${esc(settings.step4_body)}</p>
          </div>
        </div>
      </div>
    </section>

    <section class="section" style="padding-top:10px;">
      <div class="container">
        <div class="section-header">
          <h2>Verified Customer Reviews</h2>
          <p>Real feedback from completed buyer and seller escrow trades on ${esc(settings.brand_name)}.</p>
        </div>

        ${
          reviews.length === 0
            ? `<div class="card" style="text-align:center;"><p class="muted">No verified reviews yet. Complete an escrow deal to post the first review!</p></div>`
            : `<div class="grid-3">
                ${reviews
                  .map(
                    (r) => `
                  <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                        <span class="stars">${renderStars(r.rating)}</span>
                        <span class="badge ${r.reviewer_role === 'buyer' ? 'badge-blue' : 'badge-green'}">
                          Verified ${esc(r.reviewer_role)}
                        </span>
                      </div>
                      <p style="margin:0;color:var(--ink-body);font-size:0.93rem;">"${esc(r.comment)}"</p>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px;border-top:1px solid var(--ice-bg);font-size:0.82rem;">
                      <div>
                        <a href="/u/${esc(r.reviewer_username)}" data-link="/u/${esc(r.reviewer_username)}" style="font-weight:700;color:var(--blue-primary);">
                          @${esc(r.reviewer_username)}
                        </a>
                        <span class="muted"> &rarr; @${esc(r.reviewee_username)}</span>
                      </div>
                      <span class="muted">${esc(r.platform || 'Social')} &middot; ${esc(r.ig_handle)}</span>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
        }
      </div>
    </section>

    <section class="home-admin-strip">
      <div class="container home-admin-strip-inner">
        <span class="muted" style="font-size:.86rem;">Escrow Desk Operator?</span>
        <a href="/admin-login" data-link="/admin-login" class="btn btn-outline btn-sm">Admin Login</a>
      </div>
    </section>
  `;
}
