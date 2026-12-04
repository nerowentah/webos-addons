// Allowlists for the TV identity values that end up in a User-Agent template,
// in the patched Cobalt ELF (latin1, NUL-padded C strings) and in the native
// preload script. They come from `ares-device -i`, CLI flags and workflow
// inputs; anything outside these shapes (CR/LF, quotes, `)`/`,`, `$`, NUL,
// non-ASCII) could break the UA header, the C string or the script, so it is
// refused rather than escaped. Pure, so `node --test` runs it directly.

/** A model or full SKU: "QNED86", "65QNED86ASA.ATSFLJD", "OLED65C3PUA". */
const MODEL = /^[A-Z0-9][\w.-]{0,39}$/i;
/** A dotted firmware number: "33.31.75", "03.20.01", "1.0". */
const FIRMWARE = /^\d{1,3}(?:\.\d{1,3}){1,3}$/;
/** A four-digit model year. */
const YEAR = /^\d{4}$/;

export type IdentityField = 'model' | 'modelFull' | 'firmware' | 'year';

const PATTERNS: Record<IdentityField, RegExp> = {
  model: MODEL,
  modelFull: MODEL,
  firmware: FIRMWARE,
  year: YEAR
};

/** Whether `value` has the shape allowed for `field`. */
export function isValidIdentity(field: IdentityField, value: string): boolean {
  return PATTERNS[field].test(value);
}

/** Returns `value`, or throws naming the field when it has the wrong shape. */
export function checkIdentity(field: IdentityField, value: string): string {
  if (!isValidIdentity(field, value)) {
    throw new Error(
      `${field} ${JSON.stringify(value)} is not allowed (expected ${String(PATTERNS[field])})`
    );
  }
  return value;
}

/** `value` when it has the right shape, else undefined (for values read from a TV). */
export function identityOrUndefined(
  field: IdentityField,
  value: string | undefined
): string | undefined {
  return value !== undefined && isValidIdentity(field, value)
    ? value
    : undefined;
}

// CLI for the release workflow's dispatch inputs, so the allowlists live only
// here: `node identity-values.ts model=QNED86 firmware=33.31.75 ...`; empty
// values are skipped.
if (import.meta.main) {
  try {
    for (const arg of process.argv.slice(2)) {
      const eq = arg.indexOf('=');
      const field = arg.slice(0, eq) as IdentityField;
      const value = arg.slice(eq + 1);
      if (eq < 0 || !(field in PATTERNS))
        throw new Error(`unknown field ${arg}`);
      if (value !== '') checkIdentity(field, value);
    }
  } catch (error) {
    console.error(`::error::${(error as Error).message}`);
    process.exit(1);
  }
}
