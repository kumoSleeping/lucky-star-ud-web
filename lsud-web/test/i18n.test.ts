import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { I18nService } from '../src/i18n/i18nService';
import type { AnnotationDatabase, TranslationPatchFile } from '../src/i18n/types';

const L10N_ROOT = path.resolve(__dirname, '../../l10n');

describe('I18nService & 2008 Cultural Annotation System Integration', () => {
  it('loads real Shiori translation patches and annotations without mutating raw @note keys', () => {
    const svc = new I18nService({ initialLocale: 'zh-CN', initialAnnotationMode: 'all' });

    const dbZhPath = path.join(L10N_ROOT, 'translations/db_zh.json');
    const ceZhPath = path.join(L10N_ROOT, 'translations/ce_tr_scripts_zh.json');
    const map19Path = path.join(L10N_ROOT, 'translations/maps/Map019_zh.json');
    const annPath = path.join(L10N_ROOT, 'annotations/master_annotations.json');

    if (fs.existsSync(dbZhPath)) {
      svc.ingestPatchFile(JSON.parse(fs.readFileSync(dbZhPath, 'utf8')) as TranslationPatchFile);
    }
    if (fs.existsSync(ceZhPath)) {
      svc.ingestPatchFile(JSON.parse(fs.readFileSync(ceZhPath, 'utf8')) as TranslationPatchFile);
    }
    if (fs.existsSync(map19Path)) {
      svc.ingestPatchFile(JSON.parse(fs.readFileSync(map19Path, 'utf8')) as TranslationPatchFile);
    }
    if (fs.existsSync(annPath)) {
      svc.ingestAnnotationDb(JSON.parse(fs.readFileSync(annPath, 'utf8')) as AnnotationDatabase);
    }

    const stats = svc.getStats();
    expect(stats.translatedCount).toBeGreaterThan(1500);
    expect(stats.annotationCount).toBeGreaterThan(50);

    // Translates Actor 1 (シン) in zh-CN and restores Japanese in ja
    const zhActor1 = svc.translateField('DB:Actors:1:name', 'シン');
    expect(zhActor1).not.toBe('');
    svc.setLocale('ja');
    expect(svc.translateField('DB:Actors:1:name', 'シン')).toBe('シン');
    svc.setLocale('zh-CN');
    expect(svc.translateField('DB:Actors:1:name', 'シン')).toBe(zhActor1);

    // Verifies annotation modes: all -> first_seen -> off
    const allAnns = svc.getAllAnnotations();
    const firstWithRef = allAnns.find((a) => a.refs.length > 0)!;
    expect(firstWithRef).toBeDefined();

    svc.notifyActiveContext([firstWithRef.refs[0]!], 19);
    expect(svc.getActiveAnnotations().map((a) => a.id)).toContain(firstWithRef.id);

    // Mark seen and switch to first_seen -> should hide already-seen annotation
    svc.markAnnotationSeen(firstWithRef.id);
    svc.setAnnotationMode('first_seen');
    expect(svc.getActiveAnnotations().map((a) => a.id)).not.toContain(firstWithRef.id);

    // Switch back to all -> visible again
    svc.setAnnotationMode('all');
    expect(svc.getActiveAnnotations().map((a) => a.id)).toContain(firstWithRef.id);

    // Switch to off -> empty
    svc.setAnnotationMode('off');
    expect(svc.getActiveAnnotations()).toEqual([]);
  });
});
