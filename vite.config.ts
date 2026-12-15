/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const staticRoot = resolve(__dirname, 'src/web/static');

function serviceWorkerBuildId(): Plugin {
  return {
    name: 'service-worker-build-id',
    config(_config, { command }) {
      if (command === 'serve') {
        return { define: { __BUILD_ID__: JSON.stringify('dev') } };
      }

      const files = ['favicon.png', 'manifest.json', 'theme.js', 'ts/sw.ts'];
      for (const directory of ['images', 'locales']) {
        for (const entry of readdirSync(resolve(staticRoot, directory), {
          recursive: true,
          withFileTypes: true,
        })) {
          if (entry.isFile()) {
            const path = resolve(entry.parentPath, entry.name);
            files.push(relative(staticRoot, path).replaceAll(sep, '/'));
          }
        }
      }

      const hash = createHash('sha256');
      for (const file of files.sort()) {
        const content = readFileSync(resolve(staticRoot, file));
        hash.update(`${file}\0${content.length}\0`).update(content);
      }
      return { define: { __BUILD_ID__: JSON.stringify(hash.digest('hex')) } };
    },
  };
}

export default defineConfig({
  root: 'src/web/static',
  base: '/static/',
  publicDir: false,
  plugins: [serviceWorkerBuildId()],

  build: {
    outDir: '../../../dist/static',
    emptyOutDir: true,
    manifest: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        // Main application
        app: resolve(__dirname, 'src/web/static/ts/app.ts'),
        // Authentication pages
        auth: resolve(__dirname, 'src/web/static/ts/auth.ts'),
        profile: resolve(__dirname, 'src/web/static/ts/profile.ts'),
        passwordReset: resolve(__dirname, 'src/web/static/ts/password-reset.ts'),
        // Admin pages
        adminUsers: resolve(__dirname, 'src/web/static/ts/admin-users.ts'),
        adminSessions: resolve(__dirname, 'src/web/static/ts/admin-sessions.ts'),
        // Feature pages
        importExport: resolve(__dirname, 'src/web/static/ts/import-export.ts'),
        backupManagement: resolve(__dirname, 'src/web/static/ts/backup-management.ts'),
        organize: resolve(__dirname, 'src/web/static/ts/organize.ts'),
        'manage-categories': resolve(__dirname, 'src/web/static/ts/manage-categories.ts'),
        'manage-tags': resolve(__dirname, 'src/web/static/ts/manage-tags.ts'),
        // Shared telemetry (loaded on all pages)
        telemetry: resolve(__dirname, 'src/web/static/ts/telemetry.ts'),
        // Global shortcuts/help (loaded on all pages)
        globalShortcuts: resolve(__dirname, 'src/web/static/ts/global-shortcuts.ts'),
        // Service Worker: must be emitted as a plain, unhashed root-scoped file
        sw: resolve(__dirname, 'src/web/static/ts/sw.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'sw') {
            return 'sw.js';
          }
          return 'js/[name].[hash].js';
        },
        chunkFileNames: 'js/chunks/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
      },
    },
  },

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/web/static/ts'),
      '@types': resolve(__dirname, 'src/web/static/ts/types'),
      '@components': resolve(__dirname, 'src/web/static/ts/components/index.ts'),
    },
  },

  css: {
    postcss: './postcss.config.js',
  },

  server: {
    port: Number(process.env.FRONTEND_PORT ?? 7873),
    strictPort: false,
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.BACKEND_PORT ?? 7870}`,
        changeOrigin: true,
      },
      '/auth': {
        target: `http://localhost:${process.env.BACKEND_PORT ?? 7870}`,
        changeOrigin: true,
      },
      '/static/locales': {
        target: `http://localhost:${process.env.BACKEND_PORT ?? 7870}`,
        changeOrigin: true,
      },
    },
  },
});
