/**
 * Module-level cache for File objects.
 * Stores original File references so they can be uploaded to the backend later
 * (e.g., before preprocessing or analysis).
 */
const cache = new Map<string, File>();

export function cacheFile(fileId: string, file: File): void {
  cache.set(fileId, file);
}

export function getCachedFile(fileId: string): File | undefined {
  return cache.get(fileId);
}

export function removeCachedFile(fileId: string): void {
  cache.delete(fileId);
}

export function clearFileCache(): void {
  cache.clear();
}
