# Transferly — Social Media Account Escrow Website

A local full-stack middleman escrow platform for buying and selling all social media accounts (Instagram, TikTok, YouTube, X / Twitter, Facebook, Snapchat, Telegram, Twitch, Discord, and more). All users, chats, deals, reviews, withdrawals, login activity, and AES-256 encrypted account credentials are stored directly on your device in `data/escrow.db`.

## Setup & Running Locally

1. Install dependencies:
   ```powershell
   npm.cmd install
   ```
2. Copy `.env.example` to `.env` and set your own `ADMIN_PASSWORD`.
3. Start the server:
   ```powershell
   node server/index.js
   ```
4. Open **http://localhost:3000** in your browser.

## Owner / Admin Access

- Click **Admin Login** at the very end of the Home Page (or visit `/admin-login`).
- Sign in with the `ADMIN_EMAIL` / `ADMIN_USERNAME` and `ADMIN_PASSWORD` configured in your local `.env` (you can also update the Admin password anytime inside `/admin` → **Edit Everything & Security**).
