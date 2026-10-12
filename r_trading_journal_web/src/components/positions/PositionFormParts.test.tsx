import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import {
  AssetTypePicker,
  CustomAssetFields,
  StockExchangeField,
  StockSymbolField,
} from './PositionFormParts';
import type { StockSymbolSearchStatus } from './useStockSymbolSearch';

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

  it('AssetTypePicker offers only the types it is given', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AssetTypePicker
          value="STOCK"
          onChange={() => {}}
          options={['STOCK', 'CRYPTO']}
        />
      </I18nextProvider>,
    );
    expect(screen.getByRole('button', { name: 'Stock' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crypto' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  });

  it('StockSymbolField reports the Enter key only when asked to', () => {
    const onEnter = vi.fn();
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <StockSymbolField ticker="AAPL" onTickerChange={() => {}} />
      </I18nextProvider>,
    );
    // No handler: Enter is left alone (a form around the field may use it).
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });

    rerender(
      <I18nextProvider i18n={i18n}>
        <StockSymbolField
          ticker="AAPL"
          onTickerChange={() => {}}
          onEnter={onEnter}
        />
      </I18nextProvider>,
    );
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'a' });
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  describe('StockExchangeField', () => {
    const match = {
      canonicalSymbol: 'AAPL',
      displaySymbol: 'AAPL',
      description: 'Apple Inc',
      exchange: {
        id: 'us',
        exchangeCode: 'US',
        name: 'NASDAQ',
        currency: 'USD',
      },
    };
    const renderField = (status: StockSymbolSearchStatus, onRetry = () => {}) =>
      render(
        <I18nextProvider i18n={i18n}>
          <StockExchangeField
            status={status}
            matches={status === 'matched' ? [match] : []}
            selected={status === 'matched' ? match : null}
            onPick={() => {}}
            showAll={false}
            onShowAllChange={() => {}}
            onRetry={onRetry}
          />
        </I18nextProvider>,
      );

    it.each([
      ['idle', 'positions.exchangeAwaitingSymbol'],
      ['searching', 'positions.searchingSymbol'],
      ['no-matches', 'positions.noMatchesFound'],
      ['unsupported-currency', 'positions.unsupportedCurrencyOnly'],
      ['error', 'positions.searchError'],
    ] as const)(
      'says what is going on when the search is %s',
      (status, key) => {
        renderField(status);
        expect(screen.getByText(i18n.t(key))).toBeInTheDocument();
      },
    );

    it('lists the exchanges once the search has found some', () => {
      renderField('matched');
      expect(screen.getByText('NASDAQ')).toBeInTheDocument();
    });

    it('offers to search again after a failed search', () => {
      const onRetry = vi.fn();
      renderField('error', onRetry);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });
});
