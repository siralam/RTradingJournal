import { DateFilter, Transaction } from '../../types';

export type { DateFilter };

export function filterTransactionsByDate(
  transactions: Transaction[],
  dateFilter: DateFilter,
): Transaction[] {
  if (dateFilter === 'ALL') return transactions;
  const { start } = getDateRangeFromFilter(dateFilter);
  return transactions.filter((t) => new Date(t.date) >= start);
}

export function getDateRangeFromFilter(dateFilter: DateFilter): {
  start: Date;
  end: Date;
} {
  const end = new Date();
  let start: Date;
  switch (dateFilter) {
    case '1M':
      start = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate());
      break;
    case '6M':
      start = new Date(end.getFullYear(), end.getMonth() - 6, end.getDate());
      break;
    case 'YTD':
      start = new Date(end.getFullYear(), 0, 1);
      break;
    case '1Y':
      start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
      break;
    case 'ALL':
    default:
      start = new Date(2020, 0, 1);
      break;
  }
  return { start, end };
}
