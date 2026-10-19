/**
 * The owner emails in `ADMIN_EMAILS` (comma-separated, case-insensitive):
 * trimmed, lowercased, blanks dropped. One rule for every reader — the admin
 * role grant (ADR-44) and the stale-price alarm's recipients (ADR-82).
 */
export function parseAdminEmails(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
}
