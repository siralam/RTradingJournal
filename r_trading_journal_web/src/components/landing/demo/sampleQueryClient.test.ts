import { describe, it, expect, vi } from 'vitest';
import { MutationObserver } from '@tanstack/react-query';
import { createSampleQueryClient } from './sampleQueryClient';

describe('createSampleQueryClient', () => {
  it('fails every mutation without running its own function', async () => {
    // Stands in for a hook's real save function (which would call the API).
    const realSave = vi.fn(() => Promise.resolve('saved'));
    const client = createSampleQueryClient(() => undefined);
    const observer = new MutationObserver(client, { mutationFn: realSave });
    await expect(observer.mutate()).rejects.toThrow(
      'The front page preview cannot save anything',
    );
    expect(realSave).not.toHaveBeenCalled();
  });
});
