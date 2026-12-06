import { apiFetch, esc, fmtDate, showToast, store } from '../api.js';
import { openCreateDealModal } from './profile.js';

export async function renderMessages(container, navigate, queryParams) {
  if (!store.user) {
    navigate('/login?next=%2Fmessages');
    return () => {};
  }

  container.innerHTML = `
    <div class="container page-wrap">
      <div class="page-title-row">
        <div>
          <h2 style="margin-bottom:4px;">Direct Messages</h2>
          <p class="muted" style="margin:0;">Negotiate price with any @username (text-only chat), then open an Escrow Deal.</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="msg-admin-quick">Message @escrow_admin</button>
      </div>

      <div class="chat-layout">
        <div class="chat-sidebar">
          <div style="padding:12px;border-bottom:1px solid var(--border-soft);background:#F8FBFF;">
            <form id="new-chat-form" style="display:flex;gap:6px;">
              <input type="text" class="form-control" id="new-chat-username" placeholder="@username..." style="padding:7px 10px;font-size:.86rem;" required />
              <button type="submit" class="btn btn-primary btn-sm">Chat</button>
            </form>
          </div>
          <div id="threads-list" style="flex:1;overflow-y:auto;"></div>
        </div>

        <div class="chat-main" id="chat-main-pane">
          <div style="margin:auto;text-align:center;padding:30px;" class="muted">
            Select a conversation or enter a trader's <strong>@username</strong> on the left to start chatting.
          </div>
        </div>
      </div>
    </div>
  `;

  let activeThreadId = Number(queryParams.get('thread')) || null;
  let activeCounterparty = null;

  async function loadThreads() {
    const { threads } = await apiFetch('/api/messages/threads');
    const listEl = document.getElementById('threads-list');
    if (!listEl) return;

    if (threads.length === 0) {
      listEl.innerHTML = `<p class="muted" style="padding:16px;font-size:.86rem;">No direct chats yet. Enter a @username above.</p>`;
    } else {
      listEl.innerHTML = threads
        .map(
          (t) => `
        <div class="chat-thread-item ${t.id === activeThreadId ? 'active' : ''}" data-thread-id="${t.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>@${esc(t.counterparty?.username || 'user')}</strong>
            ${
              t.counterparty?.role === 'admin'
                ? '<span class="badge badge-blue" style="font-size:.68rem;">Admin</span>'
                : ''
            }
          </div>
          <div class="muted" style="font-size:.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${esc(t.lastMessage?.body || 'No messages yet')}
          </div>
        </div>
      `
        )
        .join('');

      listEl.querySelectorAll('.chat-thread-item').forEach((item) => {
        item.addEventListener('click', () => openThread(Number(item.dataset.threadId)));
      });
    }

    if (activeThreadId) {
      await openThread(activeThreadId);
    }
  }

  async function openThread(threadId) {
    activeThreadId = threadId;
    document.querySelectorAll('.chat-thread-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.threadId) === threadId);
    });

    const { thread, messages } = await apiFetch(`/api/messages/direct/${threadId}`);
    activeCounterparty = thread.counterparty;

    const mainPane = document.getElementById('chat-main-pane');
    if (!mainPane) return;

    mainPane.innerHTML = `
      <div class="chat-header">
        <div>
          <a href="/u/${esc(activeCounterparty.username)}" data-link="/u/${esc(activeCounterparty.username)}" style="font-weight:700;font-size:1.05rem;color:var(--blue-primary);">
            @${esc(activeCounterparty.username)}
          </a>
          <span class="muted" style="margin-left:8px;font-size:.86rem;">${esc(activeCounterparty.displayName)}</span>
        </div>
        ${
          activeCounterparty.role !== 'admin' && store.user.role !== 'admin'
            ? `<button type="button" class="btn btn-primary btn-sm" id="chat-create-deal-btn">Finalize &amp; Create Escrow Deal</button>`
            : ''
        }
      </div>
      <div class="chat-messages" id="direct-messages-box"></div>
      <form class="chat-compose" id="direct-compose-form">
        <input type="text" class="form-control" id="direct-msg-input" placeholder="Type a message (text only)..." autocomplete="off" required />
        <button type="submit" class="btn btn-primary">Send</button>
      </form>
    `;

    const box = document.getElementById('direct-messages-box');
    const appendMsg = (m) => {
      const div = document.createElement('div');
      div.className = `msg-bubble ${m.senderId === store.user.id ? 'mine' : ''}`;
      div.innerHTML = `
        <div class="msg-meta">@${esc(m.senderUsername)} &middot; ${fmtDate(m.createdAt)}</div>
        <div>${esc(m.body)}</div>
      `;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
    };

    messages.forEach(appendMsg);

    const dealBtn = document.getElementById('chat-create-deal-btn');
    if (dealBtn) {
      dealBtn.addEventListener('click', () => openCreateDealModal(activeCounterparty.username, navigate));
    }

    document.getElementById('direct-compose-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('direct-msg-input');
      const body = input.value.trim();
      if (!body) return;
      input.value = '';
      try {
        await apiFetch(`/api/messages/direct/${threadId}`, {
          method: 'POST',
          body: JSON.stringify({ body })
        });
      } catch (err) {
        showToast('Failed to send', err.message);
      }
    });
  }

  async function openByUsername(username) {
    try {
      const { thread } = await apiFetch('/api/messages/direct', {
        method: 'POST',
        body: JSON.stringify({ username })
      });
      activeThreadId = thread.id;
      await loadThreads();
    } catch (err) {
      showToast('User not found', err.message);
    }
  }

  document.getElementById('new-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('new-chat-username').value;
    document.getElementById('new-chat-username').value = '';
    openByUsername(val);
  });

  document.getElementById('msg-admin-quick').addEventListener('click', () => {
    openByUsername('escrow_admin');
  });

  const onWsEvent = (event, data) => {
    if (event === 'direct_message' && data.threadId === activeThreadId) {
      const box = document.getElementById('direct-messages-box');
      if (box) {
        const div = document.createElement('div');
        div.className = `msg-bubble ${data.senderId === store.user.id ? 'mine' : ''}`;
        div.innerHTML = `
          <div class="msg-meta">@${esc(data.senderUsername)} &middot; ${fmtDate(data.createdAt)}</div>
          <div>${esc(data.body)}</div>
        `;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
      }
    }
  };

  await loadThreads();
  return onWsEvent;
}
