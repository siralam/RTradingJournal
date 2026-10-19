import { Decimal } from 'decimal.js';

/**
 * The ONE Decimal class and its ONE setting, for the backend AND the web app.
 *
 * Every money or ratio calculation in both apps uses this class. Keeping the
 * setting here (not one copy per app) means the same maths gives the same
 * digits in the browser and on the server.
 *
 * Each app must import Decimal through this package and must NOT install its
 * own `decimal.js`: a second copy would be a second class with its own
 * setting, and when two classes mix, the number on the LEFT of an operation
 * silently decides the precision.
 */
export const DECIMAL_CONFIG = {
  precision: 50,
  rounding: Decimal.ROUND_HALF_UP,
} as const;
Decimal.set(DECIMAL_CONFIG);

export { Decimal };

export const ZERO = new Decimal(0);
export const HUNDRED = new Decimal(100);
