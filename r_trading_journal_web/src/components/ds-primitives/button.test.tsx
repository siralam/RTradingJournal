import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button } from './button';

function classes(): string[] {
  return Array.from(screen.getByRole('button').classList);
}

describe('Button', () => {
  describe('canonical DS variants', () => {
    it('renders primary by default', () => {
      render(<Button>OK</Button>);
      expect(classes()).toContain('ds-btn');
      expect(classes()).toContain('ds-btn--primary');
    });

    it('renders destructive', () => {
      render(<Button variant="destructive">Delete</Button>);
      expect(classes()).toContain('ds-btn--destructive');
      expect(classes()).not.toContain('ds-btn--primary');
    });

    it('renders quiet', () => {
      render(<Button variant="quiet">Cancel</Button>);
      expect(classes()).toContain('ds-btn--quiet');
    });

    it('renders ghost (bordered)', () => {
      render(<Button variant="ghost">Cancel</Button>);
      expect(classes()).toContain('ds-btn--ghost');
      expect(classes()).not.toContain('ds-btn--quiet');
    });

    it('renders priceUp (BUY)', () => {
      render(<Button variant="priceUp">Buy</Button>);
      expect(classes()).toContain('ds-btn--price-up');
      expect(classes()).not.toContain('ds-btn--primary');
    });

    it('renders priceDown (SELL)', () => {
      render(<Button variant="priceDown">Sell</Button>);
      expect(classes()).toContain('ds-btn--price-down');
      expect(classes()).not.toContain('ds-btn--primary');
    });

    it('renders dividends (DIVIDEND)', () => {
      render(<Button variant="dividends">Add</Button>);
      expect(classes()).toContain('ds-btn--dividends');
      expect(classes()).not.toContain('ds-btn--primary');
    });

    it('renders neutral (typeless submit)', () => {
      render(<Button variant="neutral">Save</Button>);
      expect(classes()).toContain('ds-btn--neutral');
      expect(classes()).not.toContain('ds-btn--primary');
    });
  });

  describe('size', () => {
    it('default has no extra size class', () => {
      render(<Button>A</Button>);
      expect(classes()).not.toContain('ds-btn--sm');
      expect(classes()).not.toContain('ds-btn--icon');
    });

    it('sm adds ds-btn--sm', () => {
      render(<Button size="sm">A</Button>);
      expect(classes()).toContain('ds-btn--sm');
    });
  });

  describe('size=icon collapses variant', () => {
    // Guard against cva default-variant leak: when size is icon, the
    // icon styling is the only chrome. No other variant class should be
    // emitted, regardless of the variant prop (or its absence).
    it('icon size emits only ds-btn--icon (no variant default)', () => {
      render(<Button size="icon">+</Button>);
      const c = classes();
      expect(c).toContain('ds-btn');
      expect(c).toContain('ds-btn--icon');
      expect(c).not.toContain('ds-btn--primary');
      expect(c).not.toContain('ds-btn--destructive');
      expect(c).not.toContain('ds-btn--ghost');
      expect(c).not.toContain('ds-btn--quiet');
    });

    it('icon size suppresses explicit variant', () => {
      render(
        <Button variant="destructive" size="icon">
          x
        </Button>,
      );
      const c = classes();
      expect(c).toContain('ds-btn--icon');
      expect(c).not.toContain('ds-btn--destructive');
    });
  });

  describe('className passthrough', () => {
    it('appends caller className', () => {
      render(<Button className="my-extra">A</Button>);
      expect(classes()).toContain('my-extra');
    });
  });
});
