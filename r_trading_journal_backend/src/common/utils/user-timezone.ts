import { Prisma } from '@prisma/client';

/**
 * Read the user's IANA timezone from `UserSettings`. Returns `'UTC'`
 * when the row is missing (defensive fallback — the row is created at
 * signup, so missing means a corrupted state; UTC matches the column
 * default and preserves byte-for-byte behaviour for any pre-existing
 * caller that ran with no timezone awareness).
 *
 * Accepts either a `PrismaClient` or a `Prisma.TransactionClient` — the
 * recurring schedulers and the settings-update path both call this, and
 * the latter is inside a `$transaction` so the TZ read joins the same
 * snapshot as the template reads. Reading inside the tx is intentional:
 * it prevents the regenerate-vs-shift race where a settings PATCH could
 * commit between an outside-tx TZ fetch and an inside-tx template read.
 */
export async function getUserTimezone(
  prismaOrTx: Pick<Prisma.TransactionClient, 'userSettings'>,
  userId: string,
): Promise<string> {
  const settings = await prismaOrTx.userSettings.findUnique({
    where: { userId },
    select: { timezone: true },
  });
  return settings?.timezone ?? 'UTC';
}
