/**
 * The date header of the app's own CSV export (`src/export/`): every date
 * under it is UTC. The CSV import (`src/import/`) reads a file with this
 * header in UTC, whatever timezone the import wizard picked, so an exported
 * file can be imported again without choosing a timezone.
 */
export const UTC_DATE_HEADER = 'date (UTC)';
