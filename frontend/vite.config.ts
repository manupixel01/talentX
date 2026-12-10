import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const KNOWN_SPA_PREFIXES = [
  '/',
  '/login',
  '/tutor/login',
  '/tutor',
  '/verify-certificate',
  '/change-password',
  '/owner',
  '/superadmin',
  '/admin',
  '/judge',
  '/student',
];

function isKnownSpaPath(pathname: string): boolean {
  if (pathname === '/') return true;
  return KNOWN_SPA_PREFIXES.some(
    (prefix) => prefix !== '/' && (pathname === prefix || pathname.startsWith(`${prefix}/`))
  );
}

function spaSeoAndNotFoundPlugin(): Plugin {
  const publicDir = path.resolve(__dirname, 'public');

  const attachMiddleware = (middlewares: any) => {
    middlewares.use((req: any, res: any, next: any) => {
      const urlPath = (req.url || '/').split('?')[0];

      if (urlPath === '/robots.txt') {
        const filePath = path.join(publicDir, 'robots.txt');
        if (fs.existsSync(filePath)) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(fs.readFileSync(filePath, 'utf8'));
          return;
        }
      }

      if (urlPath === '/sitemap.xml') {
        const filePath = path.join(publicDir, 'sitemap.xml');
        if (fs.existsSync(filePath)) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/xml; charset=utf-8');
          res.end(fs.readFileSync(filePath, 'utf8'));
          return;
        }
      }

      const accept = String(req.headers?.accept || '');
      const isViteInternal =
        urlPath.startsWith('/@') ||
        urlPath.startsWith('/src/') ||
        urlPath.startsWith('/node_modules/') ||
        urlPath.startsWith('/assets/') ||
        urlPath.startsWith('/api/') ||
        path.extname(urlPath) !== '';

      if (accept.includes('text/html') && !isViteInternal && !isKnownSpaPath(urlPath)) {
        res.statusCode = 404;
      }

      next();
    });
  };

  return {
    name: 'spa-seo-and-404',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const indexHtml = path.join(distDir, 'index.html');
      const notFoundHtml = path.join(distDir, '404.html');
      if (fs.existsSync(indexHtml)) {
        fs.copyFileSync(indexHtml, notFoundHtml);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), spaSeoAndNotFoundPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-query': ['@tanstack/react-query', 'axios', 'zustand'],
          'vendor-charts': ['recharts'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: ['.trycloudflare.com'],
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
});
