import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import { AssetTypePicker, CustomAssetFields } from './PositionFormParts';

describe('PositionFormParts', () => {
  beforeEach(() => {
    void i18n.changeLanguage('en');
  });

  it('AssetTypePicker marks the picked type and reports a new pick', () => {
    const onChange = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <AssetTypePicker value="STOCK" onChange={onChange} />
      </I18nextProvider>,
    );
    expect(screen.getByRole('button', { name: 'Stock' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Crypto' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(onChange).toHaveBeenCalledWith('CUSTOM');
  });

  it('AssetTypePicker picks nothing before the first choice', () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AssetTypePicker value="" onChange={() => {}} />
      </I18nextProvider>,
    );
    expect(container.querySelector('[aria-selected="true"]')).toBeNull();
  });

  it('CustomAssetFields reports what is typed in each field', () => {
    const onTickerChange = vi.fn();
    const onNameChange = vi.fn();
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CustomAssetFields
          ticker=""
          onTickerChange={onTickerChange}
          name=""
          onNameChange={onNameChange}
        />
      </I18nextProvider>,
    );
    fireEvent.change(container.querySelector('#customTicker')!, {
      target: { value: 'Gold-Bars' },
    });
    fireEvent.change(container.querySelector('#customName')!, {
      target: { value: 'Gold in the safe' },
    });
    // The ticker keeps the exact case typed (a custom ticker is free text).
    expect(onTickerChange).toHaveBeenCalledWith('Gold-Bars');
    expect(onNameChange).toHaveBeenCalledWith('Gold in the safe');
  });
});
