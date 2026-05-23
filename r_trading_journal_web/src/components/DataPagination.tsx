import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from './ds-primitives/pagination';
import { Input } from './ds-primitives/input';
import { Button } from './ds-primitives/button';
import { ChevronRight } from 'lucide-react';

interface DataPaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  isLoading?: boolean;
}

export function DataPagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  isLoading = false,
}: DataPaginationProps) {
  const { t } = useTranslation();
  const [jumpPage, setJumpPage] = useState('');

  if (totalPages <= 1) return null;

  const handleJumpToPage = () => {
    const page = parseInt(jumpPage);
    if (page >= 1 && page <= totalPages && !isLoading) {
      onPageChange(page);
      setJumpPage('');
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleJumpToPage();
    }
  };

  const getPageNumbers = () => {
    const pages: (number | 'ellipsis')[] = [];
    const maxVisible = 5;

    if (totalPages <= maxVisible) {
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i);
      }
    } else {
      pages.push(1);

      if (currentPage > 3) {
        pages.push('ellipsis');
      }

      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);

      for (let i = start; i <= end; i++) {
        pages.push(i);
      }

      if (currentPage < totalPages - 2) {
        pages.push('ellipsis');
      }

      pages.push(totalPages);
    }

    return pages;
  };

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <div className="flex items-center justify-between gap-4 mt-6 pt-4 border-t">
      <div className="text-xs text-gray-500 whitespace-nowrap">
        {t('pagination.showingItems', {
          start: startItem,
          end: endItem,
          total: totalItems,
        })}
      </div>

      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-gray-500 whitespace-nowrap hidden sm:inline">
            {t('pagination.goTo')}
          </span>
          <Input
            type="number"
            min="1"
            max={totalPages}
            value={jumpPage}
            onChange={(e) => setJumpPage(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder={t('pagination.page')}
            className="w-16 h-7 text-xs px-2"
            disabled={isLoading}
          />
          <Button
            onClick={handleJumpToPage}
            disabled={!jumpPage || isLoading}
            size="sm"
            variant="outline"
            className="h-7 w-7 p-0"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={() =>
                  currentPage > 1 && !isLoading && onPageChange(currentPage - 1)
                }
                className={`h-7 px-2 text-xs ${currentPage <= 1 || isLoading ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}
              />
            </PaginationItem>

            {getPageNumbers().map((page, index) => (
              <PaginationItem key={index}>
                {page === 'ellipsis' ? (
                  <PaginationEllipsis className="h-7 w-7" />
                ) : (
                  <PaginationLink
                    onClick={() => !isLoading && onPageChange(page)}
                    isActive={currentPage === page}
                    className={`h-7 w-7 text-xs ${isLoading ? 'pointer-events-none' : 'cursor-pointer'}`}
                  >
                    {page}
                  </PaginationLink>
                )}
              </PaginationItem>
            ))}

            <PaginationItem>
              <PaginationNext
                onClick={() =>
                  currentPage < totalPages &&
                  !isLoading &&
                  onPageChange(currentPage + 1)
                }
                className={`h-7 px-2 text-xs ${currentPage >= totalPages || isLoading ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}
