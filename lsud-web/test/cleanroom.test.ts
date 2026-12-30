import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildAssetIndex,
  CANONICAL_7Z_SHA256,
  parseMegaFolderUrl,
  runBuildBundle,
} from '../tools/build-web-bundle.mjs';

const WEB_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = fs.existsSync(path.resolve(WEB_ROOT, '../l10n'))
  ? path.resolve(WEB_ROOT, '..')
  : WEB_ROOT;

describe('Clean-Room GitHub Boundary & One-Click Bundle Builder (kumo #184, #186)', () => {
  it('excludes all original .7z, game/, .work*, poster, and raw source dumps at the true repository root via git', () => {
    expect(fs.existsSync(path.join(REPO_ROOT, '.gitignore'))).toBe(true);

    const tmpGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsud-gitcheck-'));
    try {
      execFileSync('git', ['--git-dir', tmpGitDir, 'init', '-q']);
      const out = execFileSync(
        'git',
        [
          '--git-dir',
          tmpGitDir,
          '--work-tree',
          REPO_ROOT,
          'status',
          '--porcelain',
          '--untracked-files=all',
        ],
        { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
      );

      const candidates = out
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => line.slice(3).replace(/^"(.*)"$/, '$1'));

      const forbidden = candidates.filter(
        (f) =>
          /\.(rvdata|rgss2a|7z|zip|exe|dll|wav|mp3|ogg|opus|mid)$/i.test(f) ||
          /lsud-poster/i.test(f) ||
          /^game\//i.test(f) ||
          /^\.work/i.test(f) ||
          /^l10n\/source\//i.test(f) ||
          /^l10n\/work\//i.test(f),
      );
      expect(forbidden).toEqual([]);
      expect(candidates.some((f) => f.endsWith('package.json'))).toBe(true);

      const pkg = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'package.json'), 'utf8')) as {
        license?: string;
      };
      expect(pkg.license).toBe('MIT');
      expect(fs.existsSync(path.join(WEB_ROOT, 'LICENSE'))).toBe(true);
      expect(fs.existsSync(path.join(REPO_ROOT, 'l10n/LICENSE.md'))).toBe(true);
    } finally {
      fs.rmSync(tmpGitDir, { recursive: true, force: true });
    }
  });

  it('refuses to wipe non-empty foreign --out directories and rejects nonexistent --game-dir / --rtp-dir', async () => {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'lsud-safeout-'));
    const userNote = path.join(tmpOut, 'my-notes.txt');
    fs.writeFileSync(userNote, 'important user notes');

    try {
      await expect(
        runBuildBundle({
          outDir: tmpOut,
          gameDir: path.resolve(REPO_ROOT, 'game'),
          skipVite: true,
        }),
      ).rejects.toThrow(/Refusing to overwrite non-empty directory/);
      // Verify my-notes.txt was NOT touched!
      expect(fs.readFileSync(userNote, 'utf8')).toBe('important user notes');

      const emptyOut = path.join(tmpOut, 'sub-out');
      await expect(
        runBuildBundle({
          outDir: emptyOut,
          gameDir: path.join(tmpOut, 'nonexistent-game-dir'),
          skipVite: true,
        }),
      ).rejects.toThrow(/Invalid --game-dir/);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });

  it('parses the 5ch preservation MEGA folder URL and indexes double-dot audio filenames cleanly', () => {
    const parsed = parseMegaFolderUrl(
      'https://mega.nz/folder/P0ZSyZYT#-0nh3MZqWMI_-zedcTHTpg/folder/K1wkySBI',
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.rootHandle).toBe('P0ZSyZYT');
    expect(parsed!.subFolderHandle).toBe('K1wkySBI');
    expect(parsed!.rootKey.length).toBe(16);
    expect(CANONICAL_7Z_SHA256).toBe(
      '01954889b74b35cb42846aff01bec18d4c173f2820dc5f2cefb4128313b56486',
    );

    const gameDir = path.resolve(REPO_ROOT, 'game');
    if (fs.existsSync(gameDir)) {
      const idx = buildAssetIndex(gameDir);
      expect(idx.fileCount).toBe(733);
      expect(idx.lookup['audio/bgm/cmmetalicaver.']).toBe('Audio/BGM/cmmetalicaver..WAV');
      expect(idx.lookup['audio/bgm/cmmetalicaver']).toBe('Audio/BGM/cmmetalicaver..WAV');
    }
  });
});
