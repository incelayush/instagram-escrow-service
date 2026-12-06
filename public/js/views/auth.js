import { apiFetch, esc, setToken, showToast, store } from '../api.js';

function passwordFieldHtml(id, placeholder, minlength = '') {
  return `
    <div class="password-field">
      <input type="password" class="form-control" id="${id}" ${
        minlength ? `minlength="${minlength}"` : ''
      } placeholder="${esc(placeholder)}" required />
      <button type="button" class="pw-toggle-btn" data-target="${id}" aria-label="Show or hide password">Show</button>
    </div>
  `;
}

function wirePasswordToggles(root) {
  root.querySelectorAll('.pw-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Show' : 'Hide';
    });
  });
}

function getSafeNext(queryParams, fallback) {
  const next = queryParams?.get('next') || '';
  if (next.startsWith('/') && !next.startsWith('//')) {
    return next;
  }
  return fallback;
}

export async function renderLogin(container, navigate, onAuthSuccess, queryParams) {
  if (store.user) {
    navigate(getSafeNext(queryParams, store.user.role === 'admin' ? '/admin' : '/profile'));
    return;
  }

  const nextUrl = queryParams?.get('next') || '';
  const signupLink = nextUrl ? `/signup?next=${encodeURIComponent(nextUrl)}` : '/signup';

  container.innerHTML = `
    <div class="container page-wrap auth-page-wrap">
      <div class="card auth-card">
        <div class="auth-head">
          <h2>Login to ${esc(store.brandName)}</h2>
          <p class="muted">Enter your Gmail / email or @username to access your escrow account.</p>
        </div>

        <div id="login-error" class="alert alert-danger hidden"></div>

        <form id="login-form" novalidate>
          <div class="form-group">
            <label class="form-label">Gmail / Email or @username</label>
            <input type="text" class="form-control" id="login-identifier" placeholder="you@gmail.com or @username" autocomplete="username" required />
          </div>
          <div class="form-group">
            <label class="form-label">Password</label>
            ${passwordFieldHtml('login-password', 'Enter your password')}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Sign In</button>
        </form>

        <div class="auth-switch-box">
          <div class="muted" style="font-size:.88rem;margin-bottom:8px;">Don't have an account yet?</div>
          <a href="${esc(signupLink)}" data-link="${esc(signupLink)}" class="btn btn-outline btn-block">
            New Customer? Create Gmail Account (Sign Up) &rarr;
          </a>
          <div class="muted" style="font-size:.78rem;margin-top:12px;">
            Forgot password? Contact <strong>@escrow_admin</strong> after creating or accessing your desk ticket.
          </div>
        </div>
      </div>
    </div>
  `;

  wirePasswordToggles(container);

  const errBox = document.getElementById('login-error');
  const showError = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove('hidden');
  };

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const identifier = document.getElementById('login-identifier').value.trim();
    const password = document.getElementById('login-password').value;

    if (!identifier || !password) {
      showError('Please enter your Gmail / @username and password, or click Sign Up below if you are new.');
      return;
    }

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password })
      });
      setToken(data.token);
      await onAuthSuccess(data.user);
      showToast(`Welcome back, @${data.user.username || data.user.displayName}!`);
      navigate(getSafeNext(queryParams, data.user.role === 'admin' ? '/admin' : '/profile'));
    } catch (err) {
      showError(err.message);
    }
  });
}

export async function renderSignup(container, navigate, onAuthSuccess, queryParams) {
  if (store.user) {
    navigate(getSafeNext(queryParams, '/profile'));
    return;
  }

  const nextUrl = queryParams?.get('next') || '';
  const loginLink = nextUrl ? `/login?next=${encodeURIComponent(nextUrl)}` : '/login';

  container.innerHTML = `
    <div class="container page-wrap auth-page-wrap">
      <div class="card auth-card">
        <div class="auth-head">
          <h2>Create Your ${esc(store.brandName)} Account</h2>
          <p class="muted">Sign up with Gmail to buy and sell social media accounts safely through escrow.</p>
        </div>

        <div id="signup-error" class="alert alert-danger hidden"></div>

        <form id="signup-form" novalidate>
          <div class="form-group">
            <label class="form-label">Gmail Address</label>
            <input type="email" class="form-control" id="signup-email" placeholder="yourname@gmail.com" autocomplete="email" required />
          </div>
          <div class="form-group">
            <label class="form-label">Unique @username (used for search &amp; deals)</label>
            <input type="text" class="form-control" id="signup-username" placeholder="e.g. alex_pages" autocomplete="off" required />
          </div>
          <div class="form-group">
            <label class="form-label">Display Name</label>
            <input type="text" class="form-control" id="signup-name" placeholder="Your full or brand name" autocomplete="name" required />
          </div>
          <div class="form-group">
            <label class="form-label">Password (min 6 characters)</label>
            ${passwordFieldHtml('signup-password', 'Create a strong password', '6')}
          </div>
          <div class="form-group">
            <label class="form-label">Confirm Password</label>
            ${passwordFieldHtml('signup-confirm', 'Re-enter your password', '6')}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Create Account</button>
        </form>

        <div class="auth-switch-box">
          <div class="muted" style="font-size:.88rem;margin-bottom:8px;">Already registered on ${esc(store.brandName)}?</div>
          <a href="${esc(loginLink)}" data-link="${esc(loginLink)}" class="btn btn-outline btn-block">
            Already Have an Account? Sign In &rarr;
          </a>
        </div>
      </div>
    </div>
  `;

  wirePasswordToggles(container);

  const errBox = document.getElementById('signup-error');
  const showError = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove('hidden');
  };

  document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const email = document.getElementById('signup-email').value.trim();
    const username = document.getElementById('signup-username').value.trim();
    const displayName = document.getElementById('signup-name').value.trim();
    const password = document.getElementById('signup-password').value;
    const confirm = document.getElementById('signup-confirm').value;

    if (!email || !username || !displayName || !password) {
      showError('Please fill in all fields.');
      return;
    }
    if (password.length < 6) {
      showError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      showError('Passwords do not match.');
      return;
    }

    try {
      const data = await apiFetch('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ email, username, displayName, password })
      });
      setToken(data.token);
      await onAuthSuccess(data.user);
      showToast(`Account @${data.user.username} created!`);
      navigate(getSafeNext(queryParams, '/profile'));
    } catch (err) {
      showError(err.message);
    }
  });
}

export async function renderAdminLogin(container, navigate, onAuthSuccess) {
  if (store.user?.role === 'admin') {
    navigate('/admin');
    return;
  }

  container.innerHTML = `
    <div class="container page-wrap auth-page-wrap">
      <div class="card auth-card">
        <div class="auth-head">
          <span class="badge badge-blue" style="margin-bottom:8px;">Owner Desk</span>
          <h2>${esc(store.brandName)} Admin Login</h2>
          <p class="muted">Authorized middleman access only.</p>
        </div>

        <div id="admin-login-error" class="alert alert-danger hidden"></div>

        <form id="admin-login-form" novalidate>
          <div class="form-group">
            <label class="form-label">Admin Email or @username</label>
            <input type="text" class="form-control" id="admin-identifier" placeholder="admin@transferly.local" autocomplete="username" required />
          </div>
          <div class="form-group">
            <label class="form-label">Admin Password</label>
            ${passwordFieldHtml('admin-password', 'Enter admin password')}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Sign In to Admin Desk</button>
        </form>

        <div class="auth-switch-box">
          <a href="/" data-link="/" class="link-btn">&larr; Return to Home Page</a>
        </div>
      </div>
    </div>
  `;

  wirePasswordToggles(container);

  const errBox = document.getElementById('admin-login-error');
  const showError = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove('hidden');
  };

  document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const identifier = document.getElementById('admin-identifier').value.trim();
    const password = document.getElementById('admin-password').value;

    if (!identifier || !password) {
      showError('Please enter your Admin email/@username and password.');
      return;
    }

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password })
      });
      if (data.user.role !== 'admin') {
        showError('This account does not have Admin privileges.');
        return;
      }
      setToken(data.token);
      await onAuthSuccess(data.user);
      showToast('Signed in to Admin Control Desk');
      navigate('/admin');
    } catch (err) {
      showError(err.message);
    }
  });
}
