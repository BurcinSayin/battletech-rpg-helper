import type { CatalogWarnings } from "@/lib/characters";

/**
 * Non-blocking notice for names not found in the static rules catalog. `.btcc`
 * names are version-drifted (backticks, plural "Interests", "MedTech"); a
 * catalog mismatch alone does not make a name invalid.
 */
export function CatalogWarningBanner({ warnings }: { warnings: CatalogWarnings }) {
  const names = [...warnings.skills, ...warnings.traits];
  if (names.length === 0) return null;

  return (
    <div className="rounded-md border border-hud-amber/40 bg-hud-amber/10 p-3 text-sm">
      <p className="font-medium text-hud-amber">
        ⚠ {names.length} name{names.length === 1 ? "" : "s"} not in catalog
      </p>
      <p className="mt-1 text-hud-muted">
        Names don’t need to be in the catalog to save. {names.join(", ")}
      </p>
    </div>
  );
}
