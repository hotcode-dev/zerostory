// Single source of truth for loading built character-pack asset manifests
// from a world manifest, deduped from the recipe editor's
// loadBuiltCharacterPacks() and the preview page's loadMeta(), which
// previously carried identical inline copies of this fetch loop.
import type { AnyCharacterAssetManifest, WorldManifest } from "@zerostory/schema";

// Fetch the primary character pack (manifest.characterPack) and every
// secondary profile pack (manifest.characterPacks) from the preview host's
// __pack__ route, cache-busted with the manifest's worldHash. Individual
// secondary-pack failures are swallowed (a missing/broken profile pack must
// not break the page); a primary-pack fetch failure propagates to the
// caller, matching the original inline behavior on both pages.
export async function loadBuiltCharacterPacksFromManifest(
  previewUrl: string,
  manifest: WorldManifest,
): Promise<{
  primary: AnyCharacterAssetManifest | null;
  packs: Record<string, AnyCharacterAssetManifest>;
}> {
  let primary: AnyCharacterAssetManifest | null = null;
  if (manifest.characterPack?.path) {
    const pRes = await fetch(
      `${previewUrl}__pack__/${manifest.characterPack.path}?v=${encodeURIComponent(manifest.worldHash)}`,
    );
    primary = pRes.ok ? ((await pRes.json()) as AnyCharacterAssetManifest) : null;
  }
  const packs: Record<string, AnyCharacterAssetManifest> = {};
  if (manifest.characterPacks) {
    await Promise.all(
      Object.entries(manifest.characterPacks).map(async ([pid, ref]) => {
        try {
          const pRes = await fetch(
            `${previewUrl}__pack__/${ref.path}?v=${encodeURIComponent(manifest.worldHash)}`,
          );
          if (pRes.ok) packs[pid] = (await pRes.json()) as AnyCharacterAssetManifest;
        } catch {
          // ignore individual pack load errors
        }
      }),
    );
  }
  return { primary, packs };
}
