import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAnnouncementDto } from './create-announcement.dto';

async function validateDto(input: Record<string, unknown>) {
  const dto = plainToInstance(CreateAnnouncementDto, input);
  return validate(dto);
}

const EN = { title: 'Hi', body: 'Hello world' };

describe('CreateAnnouncementDto', () => {
  it('accepts an all-users announcement with en only', async () => {
    expect(await validateDto({ audience: 'all', en: EN })).toHaveLength(0);
  });

  it('accepts a single-user announcement with both variants + url', async () => {
    const errors = await validateDto({
      audience: 'user',
      userId: 'u1',
      en: EN,
      zhTW: { body: '你好' },
      url: '/settings',
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects an unknown audience', async () => {
    const errors = await validateDto({ audience: 'everyone', en: EN });
    expect(errors.map((e) => e.property)).toContain('audience');
  });

  it('requires userId when audience is "user"', async () => {
    const errors = await validateDto({ audience: 'user', en: EN });
    expect(errors.map((e) => e.property)).toContain('userId');
  });

  it('does not require userId when audience is "all"', async () => {
    expect(await validateDto({ audience: 'all', en: EN })).toHaveLength(0);
  });

  it('requires the en variant', async () => {
    const errors = await validateDto({ audience: 'all' });
    expect(errors.map((e) => e.property)).toContain('en');
  });

  it('validates nested variant content (missing body)', async () => {
    const errors = await validateDto({
      audience: 'all',
      en: { title: 'Only a title' },
    });
    expect(errors.map((e) => e.property)).toContain('en');
  });

  it('validates the optional zh-TW variant when provided', async () => {
    const errors = await validateDto({
      audience: 'all',
      en: EN,
      zhTW: { body: '' },
    });
    expect(errors.map((e) => e.property)).toContain('zhTW');
  });

  it('rejects unsafe urls (same contract as notifications)', async () => {
    for (const url of ['javascript:alert(1)', '//evil.com', 'example.com']) {
      const errors = await validateDto({ audience: 'all', en: EN, url });
      expect(errors.map((e) => e.property)).toContain('url');
    }
  });

  it('rejects an empty en title (omit instead — never an empty string)', async () => {
    const errors = await validateDto({
      audience: 'all',
      en: { title: '', body: 'x' },
    });
    expect(errors.map((e) => e.property)).toContain('en');
  });
});
