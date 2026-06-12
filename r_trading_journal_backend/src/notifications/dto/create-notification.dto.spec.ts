import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateNotificationDto } from './create-notification.dto';

async function validateDto(input: Record<string, unknown>) {
  const dto = plainToInstance(CreateNotificationDto, input);
  return validate(dto);
}

describe('CreateNotificationDto', () => {
  it('accepts a body-only notification', async () => {
    const errors = await validateDto({ body: 'Hello' });
    expect(errors).toHaveLength(0);
  });

  it('accepts title + body + internal route url', async () => {
    const errors = await validateDto({
      title: 'Import finished',
      body: '124 transactions added',
      url: '/transactions',
    });
    expect(errors).toHaveLength(0);
  });

  it('accepts an absolute http(s) url', async () => {
    expect(
      await validateDto({ body: 'x', url: 'https://example.com/a' }),
    ).toHaveLength(0);
    expect(
      await validateDto({ body: 'x', url: 'http://example.com' }),
    ).toHaveLength(0);
  });

  it('rejects a missing or empty body', async () => {
    expect(await validateDto({})).not.toHaveLength(0);
    expect(await validateDto({ body: '' })).not.toHaveLength(0);
  });

  it('rejects an empty title (omit instead — never an empty string)', async () => {
    const errors = await validateDto({ body: 'x', title: '' });
    expect(errors.map((e) => e.property)).toContain('title');
  });

  it('rejects javascript:, data:, bare-host, and protocol-relative urls', async () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'example.com/path',
      '//evil.com',
      'ftp://example.com',
    ]) {
      const errors = await validateDto({ body: 'x', url });
      expect(errors.map((e) => e.property)).toContain('url');
    }
  });

  it('rejects over-length fields', async () => {
    expect(
      (await validateDto({ body: 'x'.repeat(1001) })).map((e) => e.property),
    ).toContain('body');
    expect(
      (await validateDto({ body: 'x', title: 't'.repeat(201) })).map(
        (e) => e.property,
      ),
    ).toContain('title');
    expect(
      (await validateDto({ body: 'x', url: `/${'u'.repeat(2048)}` })).map(
        (e) => e.property,
      ),
    ).toContain('url');
  });
});
