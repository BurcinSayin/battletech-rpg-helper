import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { computeXp, rowToDraft } from "@/lib/characters";
import {
  createCharacter,
  deleteCharacter,
} from "@/app/(app)/characters/actions";
import { DeleteCharacterButton } from "@/components/characters/delete-character-button";
import { HudButton } from "@/components/characters/ui";
import { PageContainer } from "@/components/layout/page-container";

// Dashboard: the signed-in user's characters with create / open / delete, plus a
// compact read-only list of their campaigns. RLS also exposes characters from
// campaigns the user GMs; the explicit owner filter keeps this list to "my
// characters" — a GM sees members' characters on the campaign page instead.
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await searchParams;
  const actionError =
    error === "create"
      ? "Could not create a character. Select Create blank character to try again."
      : error === "delete"
        ? "Could not delete the character. Try deleting it again."
        : null;

  const { data: rows, error: charactersError } = await supabase
    .from("characters")
    .select("*")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false });
  const characters = rows ?? [];

  // Same shape as the /campaigns index; RLS gates both sides of the embed.
  const { data: memberRows, error: campaignsError } = await supabase
    .from("campaign_members")
    .select("role, campaigns(id, name)")
    .eq("user_id", user.id);
  const campaigns = (memberRows ?? [])
    .flatMap((row) => (row.campaigns ? [{ role: row.role, ...row.campaigns }] : []))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PageContainer width="wide">
      <div className="rounded-xl border border-hud-line bg-hud-bg p-4 text-hud-text">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">Your characters</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/characters/import"
              className="rounded-md border border-hud-line px-3 py-2 text-xs font-medium uppercase tracking-wider text-hud-text transition hover:border-hud-muted"
            >
              Import .btcc
            </Link>
            <form action={createCharacter}>
              <HudButton
                type="submit"
                variant="ghost"
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hud-amber"
              >
                Create blank character
              </HudButton>
            </form>
            <Link
              href="/characters/new"
              className="rounded-md bg-hud-amber px-3 py-2 text-xs font-medium uppercase tracking-wider text-hud-bg transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hud-amber"
            >
              + New character
            </Link>
          </div>
        </div>

        {actionError && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-hud-red/40 bg-hud-red/10 p-3 text-sm text-hud-red"
          >
            {actionError}
          </p>
        )}

        {charactersError ? (
          <DashboardLoadError section="characters" />
        ) : characters.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-hud-line p-8 text-center">
            <p className="text-hud-text">No characters yet.</p>
            <p className="mt-1 text-sm text-hud-muted">
              Create your first pilot — no campaign required.
            </p>
          </div>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {characters.map((row) => {
              const draft = rowToDraft(row);
              const xp = computeXp(draft);
              const subtitle = [
                draft.scalars.aff || "No affiliation",
                `${draft.skills.length} skills`,
                `${xp.spent.toLocaleString()} XP`,
              ].join(" · ");
              return (
                <li
                  key={row.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-hud-line bg-hud-panel p-4"
                >
                  <Link
                    href={`/characters/${row.id}`}
                    className="min-w-0 flex-1"
                  >
                    <p className="truncate text-lg font-semibold text-hud-text">
                      {row.name}
                    </p>
                    <p className="mt-1 truncate text-sm text-hud-muted">
                      {subtitle}
                    </p>
                  </Link>
                  <DeleteCharacterButton
                    name={row.name}
                    deleteAction={deleteCharacter.bind(null, row.id)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Read-only: create / join / leave all live on /campaigns and the detail
          page. Deliberately no second "+ New character" button here. */}
      <div className="mt-4 rounded-xl border border-hud-line bg-hud-bg p-4 text-hud-text">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Campaigns</h2>
          <Link
            href="/campaigns"
            className="rounded-md border border-hud-line px-3 py-2 text-xs font-medium uppercase tracking-wider text-hud-text transition hover:border-hud-muted"
          >
            Manage
          </Link>
        </div>

        {campaignsError ? (
          <DashboardLoadError section="campaigns" />
        ) : campaigns.length === 0 ? (
          <p className="mt-3 text-sm text-hud-muted">
            Not in any campaigns yet.
          </p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {campaigns.map((campaign) => (
              <li key={campaign.id}>
                <Link
                  href={`/campaigns/${campaign.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-hud-line bg-hud-panel px-4 py-2 transition hover:border-hud-muted"
                >
                  <span className="min-w-0 truncate text-hud-text">{campaign.name}</span>
                  <span className="shrink-0 text-xs uppercase tracking-wider text-hud-muted">
                    {campaign.role}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageContainer>
  );
}

function DashboardLoadError({ section }: { section: "characters" | "campaigns" }) {
  const messageId = `${section}-load-error`;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hud-red/40 bg-hud-red/10 p-3">
      <p id={messageId} role="alert" className="text-sm text-hud-red">
        Could not load your {section}.
      </p>
      <form action="/dashboard" method="get">
        <HudButton
          type="submit"
          aria-describedby={messageId}
          className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hud-amber"
        >
          Retry
        </HudButton>
      </form>
    </div>
  );
}
