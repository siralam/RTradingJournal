import { describe, expect, it } from 'vitest';
import { localizeRoadmapItem } from './roadmapText';
import type { RoadmapItem } from '../../types';

const FULL: RoadmapItem = {
  id: 'a',
  timeLabelEn: 'Q4 2026',
  timeLabelZhTw: '2026 第四季',
  titleEn: 'Multi-portfolio support',
  titleZhTw: '多組合支援',
  descriptionEn: 'Track several portfolios.',
  descriptionZhTw: '追蹤多個投資組合。',
};

const EN_ONLY: RoadmapItem = {
  ...FULL,
  timeLabelZhTw: null,
  titleZhTw: null,
  descriptionZhTw: null,
};

describe('localizeRoadmapItem', () => {
  it('uses the en variant for English', () => {
    expect(localizeRoadmapItem(FULL, 'en')).toEqual({
      id: 'a',
      timeLabel: 'Q4 2026',
      title: 'Multi-portfolio support',
      description: 'Track several portfolios.',
    });
  });

  it('uses the zh-TW variant for Chinese', () => {
    expect(localizeRoadmapItem(FULL, 'zh-TW')).toEqual({
      id: 'a',
      timeLabel: '2026 第四季',
      title: '多組合支援',
      description: '追蹤多個投資組合。',
    });
  });

  it.each([['zh-TW'], ['zh'], ['zh-Hant-TW'], ['ZH-tw']])(
    'recognises %s as Chinese',
    (language) => {
      expect(localizeRoadmapItem(FULL, language).title).toBe('多組合支援');
    },
  );

  it('never treats an English regional tag as Chinese', () => {
    expect(localizeRoadmapItem(FULL, 'en-GB').title).toBe(
      'Multi-portfolio support',
    );
  });

  it('falls back to en when the item is untranslated', () => {
    expect(localizeRoadmapItem(EN_ONLY, 'zh-TW')).toEqual({
      id: 'a',
      timeLabel: 'Q4 2026',
      title: 'Multi-portfolio support',
      description: 'Track several portfolios.',
    });
  });

  it('falls back per FIELD, not per item', () => {
    // A half-translated entry should show what Chinese it has. Reverting the
    // whole item would throw away a translation the owner did write.
    const partial: RoadmapItem = { ...EN_ONLY, titleZhTw: '多組合支援' };
    const result = localizeRoadmapItem(partial, 'zh-TW');

    expect(result.title).toBe('多組合支援');
    expect(result.description).toBe('Track several portfolios.');
  });

  it('treats a blank zh-TW value as absent', () => {
    // The server should never send this — blanks are normalised to null and a
    // DB constraint backs it up. Rendering an empty title would be worse than
    // showing the English one, so the client is defensive too.
    const blank: RoadmapItem = { ...FULL, titleZhTw: '   ' };
    expect(localizeRoadmapItem(blank, 'zh-TW').title).toBe(
      'Multi-portfolio support',
    );
  });

  it('keeps a null time label null in BOTH languages', () => {
    // null means "this entry has no date". It must never become the string
    // "null", an empty string, or a fabricated placeholder — the page renders
    // no label at all for it.
    const undated: RoadmapItem = {
      ...FULL,
      timeLabelEn: null,
      timeLabelZhTw: null,
    };
    expect(localizeRoadmapItem(undated, 'en').timeLabel).toBeNull();
    expect(localizeRoadmapItem(undated, 'zh-TW').timeLabel).toBeNull();
  });

  it('still shows the en time label to a Chinese reader when only it exists', () => {
    const item: RoadmapItem = { ...FULL, timeLabelZhTw: null };
    expect(localizeRoadmapItem(item, 'zh-TW').timeLabel).toBe('Q4 2026');
  });

  it('keeps a null description null in BOTH languages', () => {
    // A title-only entry. Same rule as the time label: the page renders no
    // paragraph, and this must never become "null" or an empty string that
    // the page would then draw a margin for.
    const titleOnly: RoadmapItem = {
      ...FULL,
      descriptionEn: null,
      descriptionZhTw: null,
    };
    expect(localizeRoadmapItem(titleOnly, 'en').description).toBeNull();
    expect(localizeRoadmapItem(titleOnly, 'zh-TW').description).toBeNull();
  });

  it('shows the en description to a Chinese reader who has only a zh title', () => {
    // The half-translated entry the admin form used to forbid: Chinese
    // headline, English body. Per-field fallback is what makes it read
    // correctly rather than reverting the whole item to English.
    const item: RoadmapItem = { ...FULL, descriptionZhTw: null };
    const zh = localizeRoadmapItem(item, 'zh-TW');
    expect(zh.title).toBe('多組合支援');
    expect(zh.description).toBe('Track several portfolios.');
  });

  it('leaves a Chinese reader with no description when neither variant has one', () => {
    // The en side is the last resort: there is nothing further to fall back
    // to, so a null there stays null rather than being papered over.
    const item: RoadmapItem = {
      ...FULL,
      descriptionEn: null,
      descriptionZhTw: null,
      titleZhTw: '多組合支援',
    };
    expect(localizeRoadmapItem(item, 'zh-TW').description).toBeNull();
  });
});
