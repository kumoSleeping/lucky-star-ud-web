export const CANONICAL_7Z_SHA256: string;
export const CANONICAL_7Z_BYTES: number;
export const OFFICIAL_VX_RTP202_SHA256: string;

export interface AssetIndex {
  version: number;
  fileCount: number;
  files: string[];
  lookup: Record<string, string>;
}

export interface MegaFolderSpec {
  rootHandle: string;
  rootKey: Buffer;
  subFolderHandle: string | null;
}

export function parseMegaFolderUrl(urlStr: string): MegaFolderSpec | null;
export function buildAssetIndex(gameDir: string): AssetIndex;
export function verifyAllReferencedAssets(gameDir: string, assetIndex?: AssetIndex): {
  referencedCount: number;
  missing: string[];
};
export function runBuildBundle(opts: Record<string, unknown>): Promise<void>;
