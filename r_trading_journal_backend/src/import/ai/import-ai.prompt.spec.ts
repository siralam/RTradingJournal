import { buildFileChatMessages, renderFileContext } from './import-ai.prompt';

describe('renderFileContext', () => {
  it('labels each file with a `### File:` header and joins with a blank line', () => {
    const out = renderFileContext([
      { name: 'a.csv', text: 'date,symbol\n2024-01-01,AAPL' },
      { name: 'b.xlsx', text: '# Sheet: S1\nx,y' },
    ]);
    expect(out).toBe(
      '### File: a.csv\ndate,symbol\n2024-01-01,AAPL\n\n' +
        '### File: b.xlsx\n# Sheet: S1\nx,y',
    );
  });
});

describe('buildFileChatMessages', () => {
  it('puts the file text in a single leading SYSTEM message, then history, then the user question', () => {
    const messages = buildFileChatMessages({
      files: [{ name: 'a.csv', text: 'col\n1' }],
      history: [
        { role: 'user', content: 'earlier q' },
        { role: 'assistant', content: 'earlier a' },
      ],
      message: 'how many rows?',
    });

    expect(messages).toHaveLength(4);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('### File: a.csv');
    expect(messages[0].content).toContain('col\n1');
    // The system framing must instruct the model to answer only from the files.
    expect(messages[0].content.toLowerCase()).toContain('only');

    expect(messages[1]).toEqual({ role: 'user', content: 'earlier q' });
    expect(messages[2]).toEqual({ role: 'assistant', content: 'earlier a' });
    expect(messages[3]).toEqual({ role: 'user', content: 'how many rows?' });
  });

  it('works with no prior history (the first turn)', () => {
    const messages = buildFileChatMessages({
      files: [{ name: 'a.csv', text: 'x' }],
      history: [],
      message: 'hi',
    });
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[1].content).toBe('hi');
  });

  it('never carries a client-supplied system message (only files/history/message feed it)', () => {
    const messages = buildFileChatMessages({
      files: [{ name: 'a.csv', text: 'x' }],
      history: [{ role: 'user', content: 'q' }],
      message: 'hi',
    });
    expect(messages.filter((m) => m.role === 'system')).toHaveLength(1);
  });
});
