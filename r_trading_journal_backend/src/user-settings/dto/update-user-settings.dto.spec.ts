import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserSettingsDto } from './update-user-settings.dto';

/**
 * Targeted DTO-validation tests covering the timezone wiring through the
 * full plainToInstance + class-validator pipeline (i.e. the same path
 * NestJS's global ValidationPipe takes for incoming PUT bodies). Catches
 * a regression in the decorator chain that the isolated validator spec
 * would miss (e.g. someone drops `@IsIanaTimezone()` from the DTO).
 *
 * Behaviour-rich coverage of the IANA utility lives in
 * `src/common/utils/timezone.spec.ts` and
 * `src/common/validators/is-iana-timezone.validator.spec.ts`.
 */
async function errors(payload: Record<string, unknown>) {
  const instance = plainToInstance(UpdateUserSettingsDto, payload);
  return validate(instance);
}

describe('UpdateUserSettingsDto — timezone field', () => {
  it('accepts a valid IANA timezone', async () => {
    expect(await errors({ timezone: 'Asia/Hong_Kong' })).toEqual([]);
    expect(await errors({ timezone: 'UTC' })).toEqual([]);
  });

  it('accepts an alias (canonicalisation happens at the service layer)', async () => {
    expect(await errors({ timezone: 'US/Eastern' })).toEqual([]);
    expect(await errors({ timezone: 'utc' })).toEqual([]);
  });

  it('rejects an unknown timezone with the IANA error', async () => {
    const errs = await errors({ timezone: 'Foo/Bar' });
    expect(errs).toHaveLength(1);
    expect(errs[0].property).toBe('timezone');
    expect(Object.keys(errs[0].constraints ?? {})).toContain('isIanaTimezone');
  });

  it('rejects an empty string', async () => {
    const errs = await errors({ timezone: '' });
    expect(errs).toHaveLength(1);
    expect(errs[0].property).toBe('timezone');
  });

  it('treats missing timezone as optional (no error)', async () => {
    expect(await errors({})).toEqual([]);
  });
});

describe('UpdateUserSettingsDto — currency field', () => {
  it('accepts a supported base currency (incl. the newly-added CNY)', async () => {
    expect(await errors({ currency: 'USD' })).toEqual([]);
    expect(await errors({ currency: 'CNY' })).toEqual([]);
  });

  it('rejects an unsupported base currency with the isIn constraint', async () => {
    const errs = await errors({ currency: 'XYZ' });
    expect(errs).toHaveLength(1);
    expect(errs[0].property).toBe('currency');
    expect(Object.keys(errs[0].constraints ?? {})).toContain('isIn');
  });

  it('treats missing currency as optional (no error)', async () => {
    expect(await errors({})).toEqual([]);
  });
});

describe('UpdateUserSettingsDto — theme field', () => {
  it('accepts light and dark', async () => {
    expect(await errors({ theme: 'light' })).toEqual([]);
    expect(await errors({ theme: 'dark' })).toEqual([]);
  });

  it('accepts an explicit null (clears the choice)', async () => {
    expect(await errors({ theme: null })).toEqual([]);
  });

  it('rejects an unknown theme with the isIn constraint', async () => {
    // "system" is deliberately NOT accepted yet — an unset (null) theme is
    // the slot reserved for a future "follow the device" mode.
    for (const theme of ['system', 'Dark', '']) {
      const errs = await errors({ theme });
      expect(errs).toHaveLength(1);
      expect(errs[0].property).toBe('theme');
      expect(Object.keys(errs[0].constraints ?? {})).toContain('isIn');
    }
  });

  it('treats missing theme as optional (no error)', async () => {
    expect(await errors({})).toEqual([]);
  });
});

describe('UpdateUserSettingsDto — priceColors field', () => {
  it('accepts up-green and up-red', async () => {
    expect(await errors({ priceColors: 'up-green' })).toEqual([]);
    expect(await errors({ priceColors: 'up-red' })).toEqual([]);
  });

  it('rejects null and unknown values with the isIn constraint', async () => {
    // Null ("not chosen") is only the starting state; it cannot be saved.
    for (const priceColors of [null, 'red', 'UP-RED', '']) {
      const errs = await errors({ priceColors });
      expect(errs).toHaveLength(1);
      expect(errs[0].property).toBe('priceColors');
      expect(Object.keys(errs[0].constraints ?? {})).toContain('isIn');
    }
  });

  it('treats missing priceColors as optional (no error)', async () => {
    expect(await errors({})).toEqual([]);
  });
});
