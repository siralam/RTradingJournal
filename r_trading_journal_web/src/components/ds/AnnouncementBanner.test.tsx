import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AnnouncementBanner, AnnouncementBanners } from './AnnouncementBanner';

describe('AnnouncementBanner', () => {
  it('defaults to the warning tone', () => {
    const { container } = render(<AnnouncementBanner>hi</AnnouncementBanner>);
    expect(container.querySelector('.ds-banner')?.className).toContain(
      'ds-banner--warning',
    );
  });

  it('asserts a danger announcement instead of politely queueing it', () => {
    const { container } = render(
      <AnnouncementBanner tone="danger">boom</AnnouncementBanner>,
    );
    expect(container.querySelector('.ds-banner')?.getAttribute('role')).toBe(
      'alert',
    );
    // Non-danger tones stay polite so routine notices don't interrupt.
    const { container: info } = render(
      <AnnouncementBanner tone="info">fyi</AnnouncementBanner>,
    );
    expect(info.querySelector('.ds-banner')?.getAttribute('role')).toBe(
      'status',
    );
  });

  it('conveys the tone to assistive tech, which colour alone cannot', () => {
    const { container } = render(
      <AnnouncementBanner tone="danger">boom</AnnouncementBanner>,
    );
    // The icon is aria-hidden, so without this the tone is invisible to a
    // screen reader.
    expect(container.querySelector('.sr-only')?.textContent).toContain('Error');
  });
});

describe('AnnouncementBanners', () => {
  it('renders nothing at all when empty, so callers can drop it in anywhere', () => {
    const { container } = render(<AnnouncementBanners banners={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('stacks several at once rather than showing only the first', () => {
    const { container } = render(
      <AnnouncementBanners
        banners={[
          { id: 'a', message: 'first' },
          { id: 'b', tone: 'info', message: 'second' },
        ]}
      />,
    );
    const banners = container.querySelectorAll('.ds-banner');
    expect(banners).toHaveLength(2);
    expect(banners[0].textContent).toContain('first');
    expect(banners[1].textContent).toContain('second');
  });
});
