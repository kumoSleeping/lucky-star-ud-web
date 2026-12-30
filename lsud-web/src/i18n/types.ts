/**
 * Multi-language & 2008 Cultural Annotation System Contract.
 * Aligned 1:1 with `l10n/ANNOTATION_SYSTEM.md`
 * and `l10n/schema/{annotation,translation}.schema.json`.
 */

export type LocaleCode = 'ja' | 'zh-CN';

export type AnnotationMode = 'off' | 'first_seen' | 'all';

export type AnnotationCategory =
  | 'meme_2ch'
  | 'niconico'
  | 'gundam_seed'
  | 'lucky_star'
  | 'anime_game_parody'
  | 'cameo'
  | 'net_slang_2008'
  | 'original_typo'
  | 'language_pun'
  | 'mechanics_note';

export type AnnotationConfidence = 'verified' | 'partial' | 'needs_check';

export interface AnnotationSource {
  title: string;
  url: string;
  note?: string;
}

export interface AnnotationEntry {
  id: string; // e.g. "AN-0001"
  term_jp: string;
  reading?: string;
  term_zh: string;
  category: AnnotationCategory;
  era_year?: string | null;
  origin_work?: string | null;
  brief: string;
  detail: string;
  translation_note?: string;
  spoiler?: boolean;
  refs: string[]; // Deterministic IDs: Map019:E001:P0:C0000, DB:Skills:121:name, PICTURE:opening1, etc.
  confidence: AnnotationConfidence;
  sources: AnnotationSource[];
}

export interface AnnotationDatabase {
  version: string;
  game: string;
  entries: AnnotationEntry[];
}

export interface TranslationPatchItem {
  zh: string | string[];
  status?: 'draft' | 'reviewed' | 'locked';
  notes?: string;
}

export interface TranslationPatchFile {
  version: string;
  lang: string;
  scope: string;
  entries: Record<string, TranslationPatchItem>;
}

/**
 * Runtime translation & annotation lookup bridge passed into GameRuntime / UI.
 * Never mutates underlying `RPG::*` database `@note` or internal keys!
 */
export interface I18nBridge {
  readonly locale: LocaleCode;
  readonly annotationMode: AnnotationMode;
  translateField(key: string, fallbackJa: string): string;
  translateLines(key: string, fallbackJaLines: string[]): string[];
  translatePictureCaption?(pictureName: string): string | null;
  notifyActiveContext(keys: string[], currentMapId?: number): void;
  recordEncountered?(keys: string[], currentMapId?: number): void;
  getAnnotationsForKey(key: string): AnnotationEntry[];
}
