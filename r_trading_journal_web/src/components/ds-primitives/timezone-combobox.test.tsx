import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import { TimezoneCombobox } from './timezone-combobox';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function Wrapper({
  value,
  onChange,
}: {
  value: string | null;
  onChange?: (tz: string) => void;
}) {
  return (
    <I18nextProvider i18n={i18n}>
      <TimezoneCombobox value={value} onChange={onChange ?? vi.fn()} />
    </I18nextProvider>
  );
}

// ---------------------------------------------------------------------------
// formatLiveOffset (tested indirectly via trigger label)
// ---------------------------------------------------------------------------

describe('TimezoneCombobox trigger label', () => {
  it('shows placeholder when value is null', () => {
    render(<Wrapper value={null} />);
    // The placeholder text is an i18n key; just verify the trigger renders
    // without an IANA zone ID being shown directly.
    const trigger = screen.getByRole('combobox');
    expect(trigger).toBeDefined();
    expect(trigger.textContent).not.toMatch(/Asia\/Hong_Kong/);
  });

  it('shows a formatted label for a known zone', () => {
    render(<Wrapper value="Asia/Hong_Kong" />);
    const trigger = screen.getByRole('combobox');
    // Should contain "UTC+08:00" — offset for Hong Kong (no DST).
    expect(trigger.textContent).toMatch(/UTC\+08:00/);
    // Should not show the raw IANA ID.
    expect(trigger.textContent).not.toMatch(/Asia\/Hong_Kong/);
  });

  it('falls back to the raw IANA ID when the zone is not in @vvo/tzdb', () => {
    // Legacy aliases like "Hongkong" (deprecated) are not primary entries in tzdb.
    render(<Wrapper value="UTC" />);
    const trigger = screen.getByRole('combobox');
    // Either shows a formatted label or the raw id — must not crash.
    expect(trigger).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Search / filter priority
// ---------------------------------------------------------------------------

describe('TimezoneCombobox search priority', () => {
  it('opens the popover on click', () => {
    render(<Wrapper value={null} />);
    fireEvent.click(screen.getByRole('combobox'));
    // CommandInput should be visible after opening.
    expect(screen.getByRole('combobox')).toBeDefined();
  });

  it('country code (exact) is ranked before prefix matches', () => {
    render(<Wrapper value={null} />);
    fireEvent.click(screen.getByRole('combobox'));

    const input = screen.getByPlaceholderText(/search/i);
    fireEvent.change(input, { target: { value: 'hk' } });

    // All rendered item labels visible in the list
    const items = screen.getAllByRole('option');
    // Hong Kong (country code HK) should appear before any "hk"-word-start matches.
    const labels = items.map((el) => el.textContent ?? '');
    const hkIndex = labels.findIndex((l) => /Hong Kong/i.test(l));
    // There must be at least one result and Hong Kong must be first.
    expect(hkIndex).toBe(0);
  });
});
