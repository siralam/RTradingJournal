import { describe, it, expect } from 'vitest';
import { parseAdminUserDetail, parseAdminAiUsageRow } from './parsers';

// Pins the two load-bearing admin ingress behaviours: nested aiUsage decimal
// inflation, and capUsd null-preservation for past months (convention 14 — a
// missing historical cap is a gap, never a fabricated 0).

describe('parseAdminUserDetail — nested aiUsage decimal inflation', () => {
  const wire = {
    id: 'u1',
    email: 'a@b.com',
    name: 'a',
    createdAt: '2026-06-01T00:00:00.000Z',
    roles: [
      {
        roleId: 'r1',
        name: 'vip',
        label: 'VIP',
        grantedAt: '2026-06-01T00:00:00.000Z',
        expiresAt: null,
      },
    ],
    hasPassword: false,
    identityProviders: ['google'],
    lockedUntil: null,
    trialEndsAt: null,
    aiUsage: { periodMonth: '2026-07', spentUsd: '0.1234', capUsd: '5' },
  };

  it('parses the nested spend/cap to Decimal and passes the rest through', () => {
    const d = parseAdminUserDetail(wire);
    expect(d.aiUsage.spentUsd.toFixed()).toBe('0.1234');
    expect(d.aiUsage.capUsd.toFixed()).toBe('5');
    expect(d.aiUsage.periodMonth).toBe('2026-07');
    expect(d.hasPassword).toBe(false);
    expect(d.roles[0].expiresAt).toBeNull();
  });

  it('a genuine "0" spend parses as Decimal zero (no ledger row = no spend)', () => {
    const d = parseAdminUserDetail({
      ...wire,
      aiUsage: { ...wire.aiUsage, spentUsd: '0' },
    });
    expect(d.aiUsage.spentUsd.isZero()).toBe(true);
  });
});

describe('parseAdminAiUsageRow — capUsd null-preservation (convention 14)', () => {
  const wire = {
    userId: 'u1',
    email: 'a@b.com',
    name: 'a',
    spentUsd: '1.5',
    capUsd: '5',
  };

  it('parses spend + current-month cap to Decimal', () => {
    const r = parseAdminAiUsageRow(wire);
    expect(r.spentUsd.toFixed()).toBe('1.5');
    expect(r.capUsd?.toFixed()).toBe('5');
  });

  it('a past-month null cap STAYS null — never fabricated to 0', () => {
    const r = parseAdminAiUsageRow({ ...wire, capUsd: null });
    expect(r.capUsd).toBeNull();
  });
});
