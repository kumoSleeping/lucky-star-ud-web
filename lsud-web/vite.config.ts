import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { buildAssetIndex } from './tools/build-web-bundle.mjs';

const MIME_BY_EXT: Record<string, string> = {
  '.rvdata': 'application/octet-stream',
  '.ini': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mid': 'audio/midi',
  '.ttf': 'font/ttf',
};

/**
 * Serves `../game` overlaid on `../.work-rtp/extracted` at `/game/*` (and `/__game/*`)
 * and `../l10n` at `/l10n/*` (and `/__l10n/*`) strictly read-only during `vite dev`.
 */
function localMountPlugin(): Plugin {
  const gameRoot = path.resolve(__dirname, '../game');
  const rtpRoot = path.resolve(__dirname, '../.work-rtp/extracted');
  const l10nRoot = path.resolve(__dirname, '../l10n');
  let cachedIndexJson: string | null = null;

  function buildCombinedDevIndex(): string {
    const rtpIdx = fs.existsSync(rtpRoot)
      ? buildAssetIndex(rtpRoot)
      : { version: 1, fileCount: 0, files: [], lookup: {} };
    const gameIdx = fs.existsSync(gameRoot)
      ? buildAssetIndex(gameRoot)
      : { version: 1, fileCount: 0, files: [], lookup: {} };
    const fileSet = new Set<string>([...rtpIdx.files, ...gameIdx.files]);
    return JSON.stringify({
      version: 1,
      fileCount: fileSet.size,
      files: Array.from(fileSet),
      lookup: { ...rtpIdx.lookup, ...gameIdx.lookup },
    });
  }

  function tryServeFile(rootDir: string, relRaw: string, res: any): boolean {
    if (!fs.existsSync(rootDir)) return false;
    const resolved = path.resolve(rootDir, relRaw);
    if (!resolved.startsWith(rootDir + path.sep) || resolved.toLowerCase().endsWith('game.exe')) {
      res.statusCode = 403;
      res.end('Forbidden');
      return true;
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return false;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
    fs.createReadStream(resolved).pipe(res);
    return true;
  }

  function serveGameMount(mountPrefix: string, urlPath: string, res: any): boolean {
    if (!urlPath.startsWith(mountPrefix + '/')) return false;
    const relRaw = decodeURIComponent(urlPath.slice(mountPrefix.length + 1));
    if (relRaw === 'asset-index.json') {
      if (!cachedIndexJson) cachedIndexJson = buildCombinedDevIndex();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(cachedIndexJson);
      return true;
    }
    // Game files override RTP files
    return tryServeFile(gameRoot, relRaw, res) || tryServeFile(rtpRoot, relRaw, res);
  }

  function serveL10nMount(mountPrefix: string, urlPath: string, res: any): boolean {
    if (!urlPath.startsWith(mountPrefix + '/')) return false;
    const relRaw = decodeURIComponent(urlPath.slice(mountPrefix.length + 1));
    return tryServeFile(l10nRoot, relRaw, res);
  }

  return {
    name: 'lsud-local-readonly-mount',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '/').split('?')[0]!;
        if (
          serveGameMount('/game', cleanUrl, res) ||
          serveGameMount('/__game', cleanUrl, res) ||
          serveL10nMount('/l10n', cleanUrl, res) ||
          serveL10nMount('/__l10n', cleanUrl, res)
        ) {
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __LSUD_APP_BUILD_ID__: JSON.stringify(process.env.LSUD_APP_BUILD_ID ?? 'dev'),
  },
  plugins: [localMountPlugin()],
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
