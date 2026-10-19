import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getClosedPositions } from './positions';
import * as client from './client';

vi.mock('./client', () => ({
  apiClient: vi.fn(),
}));

const mockApiClient = vi.mocked(client.apiClient);

const emptyPage = {
  data: [],
  pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 1 },
};

const paramsOfLastCall = () => {
  const calls = mockApiClient.mock.calls;
  return (calls[calls.length - 1][1] as { params: Record<string, unknown> })
    .params;
};

describe('getClosedPositions — tag filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiClient.mockResolvedValue(emptyPage);
  });

  it('sends the tag ids as ONE comma-separated value', async () => {
    await getClosedPositions({ tagIds: ['t1', 't2'] });
    expect(paramsOfLastCall().tagIds).toBe('t1,t2');
  });

  it('omits tagIds when no tag is picked', async () => {
    await getClosedPositions({ tagIds: [] });
    expect(paramsOfLastCall()).not.toHaveProperty('tagIds');
    await getClosedPositions({});
    expect(paramsOfLastCall()).not.toHaveProperty('tagIds');
  });
});
