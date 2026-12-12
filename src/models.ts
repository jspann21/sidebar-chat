export const catalogLifetime = 60 * 60 * 1000;

export interface ModelChoice {
  slug: string;
  displayName?: string;
  efforts?: string[];
}

// Preserve the saved label until the catalog loads. Never substitute a model.
export function resolveModel(models: readonly ModelChoice[], requested: string) {
  return !models.length || models.some(m => m.slug === requested) ? requested : '';
}

function release(id: string) {
  const match = /^gpt-(4o|4\.1|(?:[5-9]|\d{2,})(?:\.\d+)*)(?:-(mini|nano|astra|sol|terra|luna))?(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(id);
  if (!match) return;
  const [, version, family, date] = match;
  return {id, version: version === '4o' ? [4] : version.split('.').map(Number), family, date};
}

type Release = NonNullable<ReturnType<typeof release>>;

function newestFirst(a: Release, b: Release) {
  // Compare each component separately: 6.10 is newer than 6.9.
  for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
    const difference = (b.version[i] ?? 0) - (a.version[i] ?? 0);
    if (difference) return difference;
  }
  // A dated snapshot keeps the same release even if its alias changes.
  return (b.date ?? '').localeCompare(a.date ?? '');
}

export function projectChatModels(ids: readonly string[]) {
  // The project catalog also contains audio, image, realtime and embedding models.
  return [...new Set(ids)].filter(id => release(id) || /^(?:o3|o4-mini)(?:-\d{4}-\d{2}-\d{2})?$/.test(id))
    .sort((a, b) => a.localeCompare(b, 'en', {numeric: true})).map(slug => ({slug}));
}

export function isLuna(id: string) {
  return release(id)?.family === 'luna';
}

export function latestLuna(ids: readonly string[]) {
  return ids.map(release).filter((m): m is Release => m?.family === 'luna').sort(newestFirst)[0]?.id;
}
