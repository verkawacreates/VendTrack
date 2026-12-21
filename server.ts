import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/server/app.ts';
import { ensureReady } from './src/server/bootstrap.ts';
import { getDbStatus } from './src/server/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  try {
    await ensureReady();
    const db = getDbStatus();
    console.log(db.enabled ? `Database connected: ${db.database} @ ${db.host}` : 'No database configured: running in memory.');
  } catch (err) {
    console.error('Database connection failed:', err instanceof Error ? err.message : err);
  }
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`VendTrack Node.js server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
