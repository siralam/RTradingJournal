/**
 * Avatar initials: first character of each of the first two whitespace-
 * delimited words, or the first two characters of a single word. Falls back
 * to "?" for empty / whitespace-only input. Iteration is grapheme-aware via
 * `Array.from(...)` so a leading emoji or surrogate pair stays intact.
 */
export function computeInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return Array.from(parts[0]!).slice(0, 2).join('').toUpperCase();
  }
  const first = Array.from(parts[0]!)[0] ?? '';
  const second = Array.from(parts[1]!)[0] ?? '';
  return (first + second).toUpperCase();
}
