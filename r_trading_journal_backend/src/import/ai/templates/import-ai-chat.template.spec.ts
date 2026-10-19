import {
  renderExtractionError,
  renderExtractionNoData,
  renderExtractionRefusal,
  renderExtractionSuccess,
  renderExtractionTruncated,
} from './import-ai-chat.template';

describe('import-ai chat templates', () => {
  it('success: singular/plural + the "needs attention" tail (en)', () => {
    expect(renderExtractionSuccess('en', 1, 0)).toContain('1 transaction');
    const many = renderExtractionSuccess('en', 24, 3);
    expect(many).toContain('24 transactions');
    expect(many).toContain('3 of them need your attention');
    // No tail when nothing needs attention.
    expect(renderExtractionSuccess('en', 24, 0)).not.toContain('attention');
  });

  it('renders every state in zh-TW (no English leakage)', () => {
    expect(renderExtractionSuccess('zh-TW', 2, 0)).toContain('已解析');
    expect(renderExtractionRefusal('zh-TW', 'x')).toContain('無法');
    expect(renderExtractionNoData('zh-TW')).toContain('找不到');
    expect(renderExtractionTruncated('zh-TW')).toContain('太大');
    expect(renderExtractionError('zh-TW')).toContain('發生問題');
  });

  it('refusal relays a reason, or omits the colon when empty', () => {
    expect(renderExtractionRefusal('en', 'prompt injection')).toBe(
      "I couldn't extract transactions from your files: prompt injection",
    );
    expect(renderExtractionRefusal('en', '   ')).toBe(
      "I couldn't extract transactions from your files.",
    );
  });
});
