import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  MaskingProvider,
  maskFormattedAmount,
  useMasking,
} from './masking-context';
import { keepVisible } from './utils/masking';

function Probe() {
  const { masked, toggleMasked, mask } = useMasking();
  return (
    <div>
      <span data-testid="masked">{String(masked)}</span>
      <span data-testid="value">{mask('$1,234.50')}</span>
      <span data-testid="gap">{mask('--')}</span>
      <button type="button" onClick={toggleMasked}>
        toggle
      </button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe('maskFormattedAmount', () => {
  it('replaces a formatted amount with ****', () => {
    expect(maskFormattedAmount('$1,234.50')).toBe('****');
    expect(maskFormattedAmount('+HK$0')).toBe('****');
  });

  it("passes '--' (unavailable) and '' (nothing rendered) through — a gap is never disguised as a hidden value", () => {
    expect(maskFormattedAmount('--')).toBe('--');
    expect(maskFormattedAmount('')).toBe('');
  });
});

describe('keepVisible', () => {
  it('is identity — it only marks an explicit public-data decision', () => {
    expect(keepVisible('$1,234.50')).toBe('$1,234.50');
    expect(keepVisible('--')).toBe('--');
    expect(keepVisible('')).toBe('');
  });
});

describe('MaskingProvider', () => {
  it('defaults to unmasked and toggles to ****', () => {
    render(
      <MaskingProvider>
        <Probe />
      </MaskingProvider>,
    );
    expect(screen.getByTestId('masked').textContent).toBe('false');
    expect(screen.getByTestId('value').textContent).toBe('$1,234.50');

    fireEvent.click(screen.getByText('toggle'));
    expect(screen.getByTestId('masked').textContent).toBe('true');
    expect(screen.getByTestId('value').textContent).toBe('****');
    expect(screen.getByTestId('gap').textContent).toBe('--');
  });

  it('persists the pick and restores it on the next mount', () => {
    const first = render(
      <MaskingProvider>
        <Probe />
      </MaskingProvider>,
    );
    fireEvent.click(screen.getByText('toggle'));
    expect(localStorage.getItem('rtj.maskAmounts')).toBe('true');
    first.unmount();

    render(
      <MaskingProvider>
        <Probe />
      </MaskingProvider>,
    );
    expect(screen.getByTestId('masked').textContent).toBe('true');
    expect(screen.getByTestId('value').textContent).toBe('****');
  });
});
