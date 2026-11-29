import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {defineConfig} from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_VERSION = process.env.npm_package_version || '1.1.4';
const APP_VERSION_CODE = 15;

export default defineConfig(({ command }) => {
  const isBuild = command === 'build';
  // Keep `define` strictly deterministic in dev (`serve`) so Vite's dep-optimizer
  // configHash/browserHash stays stable across dev server restarts and never loads
  // two copies of React (?v=old vs ?v=new) into an already-open tab when HMR is off.
  const BUILD_TIME = isBuild ? new Date().toISOString() : `dev-v${APP_VERSION}-${APP_VERSION_CODE}`;
  const BUILD_ID =
    process.env.BUILD_ID ||
    process.env.VITE_APP_BUILD_ID ||
    (isBuild ? `v${APP_VERSION}-${APP_VERSION_CODE}-${Date.now()}` : `v${APP_VERSION}-${APP_VERSION_CODE}-dev`);

  return {
    base: process.env.CAPACITOR_BUILD ? './' : '/',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'generate-version-file',
        apply: 'build',
        buildStart() {
          try {
            const publicDir = path.resolve(ROOT_DIR, 'public');
            if (!fs.existsSync(publicDir)) {
              fs.mkdirSync(publicDir, { recursive: true });
            }
            const versionPayload = {
              version: APP_VERSION,
              versionCode: APP_VERSION_CODE,
              buildId: BUILD_ID,
              builtAt: BUILD_TIME,
            };
            fs.writeFileSync(
              path.join(publicDir, 'version.json'),
              JSON.stringify(versionPayload, null, 2)
            );
          } catch (err) {
            console.warn('[Vite build] Could not write public/version.json:', err);
          }
        },
      },
    ],
    define: {
      __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
      __APP_VERSION__: JSON.stringify(APP_VERSION),
      __BUILD_TIMESTAMP__: JSON.stringify(BUILD_TIME),
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react-router', 'react-router-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      hmr: false,
      ws: false,
      watch: {
        ignored: ['**/ios/**', '**/android/**', '**/dist/**'],
      },
    },
    esbuild: {
      drop: ['debugger'],
      pure: ['console.debug'],
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
              return 'vendor-react';
            }
            if (id.includes('react-router')) {
              return 'vendor-router';
            }
            if (id.includes('@supabase')) {
              return 'vendor-supabase';
            }
            if (id.includes('firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('leaflet')) {
              return 'vendor-leaflet';
            }
            if (id.includes('@vis.gl/react-google-maps')) {
              return 'vendor-gmaps';
            }
            if (id.includes('html2canvas') || id.includes('jspdf')) {
              return 'vendor-pdf';
            }
            if (id.includes('motion')) {
              return 'vendor-motion';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            return undefined;
          },
        },
      },
    },
    optimizeDeps: {
      entries: ['index.html', 'src/main.tsx', 'src/App.tsx'],
      holdUntilCrawlEnd: true,
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        'lucide-react',
        'motion/react',
        '@supabase/supabase-js',
        'firebase/app',
        'firebase/auth',
        '@simplewebauthn/browser',
        '@vis.gl/react-google-maps',
        'leaflet',
        'canvas-confetti',
        'jspdf',
        'html2canvas',
        '@capacitor/core',
        '@capacitor/app',
        '@capacitor/browser',
        '@capacitor/geolocation',
        '@capacitor/preferences',
        '@capacitor/push-notifications',
        '@capacitor/share',
        '@capacitor/splash-screen',
        '@capacitor/status-bar',
        '@capacitor-firebase/authentication',
      ],
    },
  };
});
