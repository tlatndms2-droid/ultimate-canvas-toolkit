const RETRY_DELAYS_MS = [50, 100, 200, 500, 1000];

/**
 * Google Drive streaming can report end-of-file early for a moment after a large write,
 * so a mismatch is only final once it survives every re-read.
 */
export async function readsBackAs<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<boolean> {
  if (matches(await read())) return true;
  for (const delay of RETRY_DELAYS_MS) {
    await new Promise<void>(resolve => setTimeout(resolve, delay));
    if (matches(await read())) return true;
  }
  return false;
}
