import { useTranslation } from 'react-i18next';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ds-primitives/select';

interface DataPaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  /**
   * When provided, a "Rows per page" selector is shown and the pager stays
   * visible even on a single page (so the size can still be changed). Omit it
   * for fixed-page-size lists — the pager then hides on a single page, matching
   * the previous behaviour.
   */
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  isLoading?: boolean;
}

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50];

/**
 * Shared table pager (design: `DesignSystem` / Transactions `.tx-pager`).
 * Numbered pages with first / prev / next / last steppers, plus an optional
 * rows-per-page selector. Used by the transactions and closed-positions
 * tables; fixed-size lists (cashflows, FX) use it without the size selector.
 */
export function DataPagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  isLoading = false,
}: DataPaginationProps) {
  const { t } = useTranslation();

  // Hide entirely when there is nothing to page. Without a size selector we
  // also hide on a single page (the old behaviour); with one we keep it so the
  // size can be changed.
  if (totalItems === 0) return null;
  if (totalPages <= 1 && !onPageSizeChange) return null;

  const go = (page: number) => {
    if (page < 1 || page > totalPages || page === currentPage || isLoading) {
      return;
    }
    onPageChange(page);
  };

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <div className="ds-pager">
      <div className="ds-pager-meta">
        {onPageSizeChange && (
          <span className="ds-pager-rows">
            <span>{t('pagination.rowsPerPage')}</span>
            <Select
              value={String(pageSize)}
              onValueChange={(v) => onPageSizeChange(Number(v))}
              disabled={isLoading}
            >
              <SelectTrigger size="sm" className="h-8 w-[4.25rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        )}
        <span>
          {t('pagination.showingItems', {
            start: startItem,
            end: endItem,
            total: totalItems,
          })}
        </span>
      </div>

      <div className="ds-pager-controls">
        <button
          type="button"
          className="ds-pager-btn ds-pager-btn--step"
          onClick={() => go(1)}
          disabled={currentPage <= 1 || isLoading}
          aria-label={t('pagination.first')}
        >
          <ChevronsLeft className="h-[15px] w-[15px]" />
        </button>
        <button
          type="button"
          className="ds-pager-btn ds-pager-btn--step"
          onClick={() => go(currentPage - 1)}
          disabled={currentPage <= 1 || isLoading}
          aria-label={t('pagination.previous')}
        >
          <ChevronLeft className="h-[15px] w-[15px]" />
        </button>

        {getPageList(currentPage, totalPages).map((page, i) =>
          page === 'ellipsis' ? (
            <span key={`e${i}`} className="ds-pager-ellipsis">
              …
            </span>
          ) : (
            <button
              key={page}
              type="button"
              className="ds-pager-btn"
              data-active={page === currentPage ? 'true' : 'false'}
              onClick={() => go(page)}
              disabled={isLoading}
              aria-current={page === currentPage ? 'page' : undefined}
            >
              {page}
            </button>
          ),
        )}

        <button
          type="button"
          className="ds-pager-btn ds-pager-btn--step"
          onClick={() => go(currentPage + 1)}
          disabled={currentPage >= totalPages || isLoading}
          aria-label={t('pagination.next')}
        >
          <ChevronRight className="h-[15px] w-[15px]" />
        </button>
        <button
          type="button"
          className="ds-pager-btn ds-pager-btn--step"
          onClick={() => go(totalPages)}
          disabled={currentPage >= totalPages || isLoading}
          aria-label={t('pagination.last')}
        >
          <ChevronsRight className="h-[15px] w-[15px]" />
        </button>
      </div>
    </div>
  );
}

/**
 * Page list with leading 1, trailing last, and a ±1 window around the current
 * page; gaps collapse to an ellipsis. ≤ 7 pages renders every number.
 */
function getPageList(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis')[] = [1];
  const lo = Math.max(2, current - 1);
  const hi = Math.min(total - 1, current + 1);
  if (lo > 2) pages.push('ellipsis');
  for (let p = lo; p <= hi; p++) pages.push(p);
  if (hi < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}
