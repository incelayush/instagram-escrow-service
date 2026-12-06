import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config, ROOT_DIR } from './config.js';
import { initDatabase } from './db.js';
import { initRealtime } from './realtime.js';
import publicRoutes from './routes/public.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import messagesRoutes from './routes/messages.js';
import dealsRoutes from './routes/deals.js';
import notificationsRoutes from './routes/notifications.js';
import adminRoutes from './routes/admin.js';

initDatabase();

const app = express();
app.use(express.json({ limit: '1mb' }));

app.use('/api/public', publicRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/deals', dealsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/admin', adminRoutes);

const publicDir = path.join(ROOT_DIR, 'public');
app.use(express.static(publicDir));

// SPA fallback for client routes (/u/:username, /deals/:id, /transfer/:id, /admin, etc.)
app.get(/^(?!\/api\/).*/, (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const server = http.createServer(app);
initRealtime(server);

server.listen(config.port, () => {
  console.log(`Transferly Escrow server running at http://localhost:${config.port}`);
  console.log(`SQLite database stored at: ${config.dbPath}`);
  console.log(`Admin login: ${config.adminEmail} (@${config.adminUsername})`);
});
