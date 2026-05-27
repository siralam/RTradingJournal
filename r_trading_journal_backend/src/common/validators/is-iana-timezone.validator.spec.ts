import { validate } from 'class-validator';
import { IsIanaTimezone } from './is-iana-timezone.validator';

class Holder {
  @IsIanaTimezone()
  timezone!: unknown;
}

async function errorsFor(value: unknown): Promise<string[]> {
  const h = new Holder();
  h.timezone = value;
  const errors = await validate(h);
  return errors.flatMap((e) =>
    Object.values(e.constraints ?? {}).map((m) => String(m)),
  );
}

describe('@IsIanaTimezone', () => {
  it('accepts valid IANA names', async () => {
    expect(await errorsFor('UTC')).toEqual([]);
    expect(await errorsFor('Asia/Hong_Kong')).toEqual([]);
    expect(await errorsFor('America/New_York')).toEqual([]);
  });

  it('accepts case-variant input and aliases', async () => {
    expect(await errorsFor('utc')).toEqual([]);
    expect(await errorsFor('Etc/UTC')).toEqual([]);
    expect(await errorsFor('GMT')).toEqual([]);
    expect(await errorsFor('US/Eastern')).toEqual([]);
  });

  it('rejects unknown names', async () => {
    const errs = await errorsFor('Foo/Bar');
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(/IANA timezone/);
  });

  it('rejects empty / non-string', async () => {
    expect((await errorsFor('')).length).toBeGreaterThan(0);
    expect((await errorsFor(null)).length).toBeGreaterThan(0);
    expect((await errorsFor(123)).length).toBeGreaterThan(0);
  });
});
