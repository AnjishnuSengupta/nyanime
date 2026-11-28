import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Dev-only security middleware: block sensitive config/dot files & IMDS probe paths
function devSecurityPlugin(): Plugin {
  return {
    name: 'nyanime-dev-security',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const p = (req.url || '').split('?')[0].toLowerCase();
        if (
          p === '/_headers' ||
          p === '/_redirects' ||
          p.startsWith('/.claude') ||
          p.startsWith('/.env') ||
          p.startsWith('/.git') ||
          p.endsWith('.local.json') ||
          p.endsWith('.local') ||
          p === '/netlify.toml' ||
          p === '/render.yaml' ||
          p === '/vercel.json' ||
          p.startsWith('/computemetadata') ||
          p.startsWith('/latest/meta-data') ||
          p.startsWith('/latest/user-data') ||
          p.startsWith('/metadata/instance') ||
          p.startsWith('/opc/v1/') ||
          p.startsWith('/opc/v2/')
        ) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '.onrender.com',
      '.nyanime.qzz.io',
      'nyanime.qzz.io',
      '.pages.dev',
      '.workers.dev'
    ],
    proxy: {
      '/aniwatch': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
      },
      // Local Torrent Stream proxy
      '/torrent-stream': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
      },
      // Local Media Stream proxy
      '/stream': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    outDir: "dist", // Explicitly set build output directory
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: {
          // Vendor chunks - split large libraries
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          'vendor-ui': [
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-tabs',
            '@radix-ui/react-toast',
            '@radix-ui/react-select',
            '@radix-ui/react-scroll-area',
          ],
          'vendor-forms': [
            'react-hook-form',
            '@hookform/resolvers',
            'zod',
          ],
          'vendor-charts': ['recharts'],
          'vendor-query': ['@tanstack/react-query'],
          'vendor-utils': [
            'axios',
            'date-fns',
            'lucide-react',
            'clsx',
            'tailwind-merge',
          ],
          'vendor-hls': ['hls.js'],
        },
      },
    },
  },
  plugins: [
    react(),
    mode === 'development' && devSecurityPlugin(),
    mode === 'development' && componentTagger(),
  ].filter(Boolean),

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  optimizeDeps: {
    exclude: [],
  },
}));
