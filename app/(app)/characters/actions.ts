"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { emptyDraft, parseBtcc, type BtccDraft } from "@/lib/btcc";
import { mechSchema, type MechData } from "@/lib/mech/schema";
import {
  ATTRIBUTE_BASE,
  ATTRIBUTE_KEYS,
  characterFormSchema,
  classifyUpdateError,
  draftToInsert,
  draftToPayload,
  formToDraft,
  prepareImport,
  reconcileWizardXp,
  looksLikeCharacter,
  NAME_MAX_LENGTH,
  rowToDraft,
  withMechPayload,
} from "@/lib/characters";

// Result of a save, surfaced to the editor client (never throws on expected
// failures so the form can render them; PT409 → reload dialog, PT403 → message).
export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; kind: "conflict" }
  | { ok: false; kind: "forbidden" | "error"; message: string };

// Result of an import. On success the action redirects into the new character
// (throws NEXT_REDIRECT and never returns), so only failures come back — the
// import client renders `message` inline and keeps the dropzone for a retry.
export type ImportResult = {
  ok: false;
  kind: "invalid" | "error";
  message: string;
};

/**
 * Create a blank character owned by the current user and open it. Usable directly
 * as a `<form action={createCharacter}>`. RLS lets a user insert a character they
 * own with a null campaign.
 */
export async function createCharacter(): Promise<void> {
  const draft = emptyDraft();
  draft.scalars.name = "New Character";
  for (const key of ATTRIBUTE_KEYS) draft.attrs[key] = ATTRIBUTE_BASE;

  await insertCharacter(draft, "/dashboard?error=create");
}

/** Shared RLS-gated create path; ownership always comes from the session. */
async function insertCharacter(
  draft: BtccDraft,
  failureRedirect?: string,
): Promise<ImportResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data, error } = await supabase
    .from("characters")
    .insert(draftToInsert(draft, user.id))
    .select("id")
    .single();

  if (error || !data) {
    console.error("[characters] create failed:", error?.code, error?.message);
    if (failureRedirect) redirect(failureRedirect);
    return {
      ok: false,
      kind: "error",
      message: "Could not create character. Please try again.",
    };
  }

  revalidatePath("/dashboard");
  redirect(`/characters/${data.id}`);
}

/**
 * Import a `.btcc` file as a new character owned by the current user. The raw
 * file text is re-parsed server-side (the client's parse is only for the
 * preview), guarded, then inserted via the same RLS-gated path as
 * `createCharacter`. On success we redirect into the editor; expected failures
 * return an `ImportResult` for the import client to render.
 */
export async function importCharacter(text: string): Promise<ImportResult> {
  const prepared = prepareImport(parseBtcc(text));
  if (!prepared.ok) {
    return {
      ok: false,
      kind: "invalid",
      message: "That file doesn't look like a BattleTech character.",
    };
  }

  const result = await insertCharacter(prepared.draft);
  return { ...result, message: "Could not import. Please try again." };
}

/** Re-parse and reconcile on the server, then open the existing editor. */
export async function createWizardCharacter(
  text: string,
  wizardXpRemaining: number,
): Promise<ImportResult> {
  const input = z
    .object({
      text: z.string(),
      wizardXpRemaining: z.number().int().nonnegative().safe(),
    })
    .safeParse({ text, wizardXpRemaining });
  if (!input.success) {
    return {
      ok: false,
      kind: "invalid",
      message: "The wizard XP balance is invalid.",
    };
  }
  const draft = parseBtcc(input.data.text);
  if (!looksLikeCharacter(draft)) {
    return {
      ok: false,
      kind: "invalid",
      message: "The wizard draft is invalid.",
    };
  }
  draft.scalars.name =
    draft.scalars.name.trim().slice(0, NAME_MAX_LENGTH) || "New Character";
  const finished = reconcileWizardXp(draft, input.data.wizardXpRemaining);
  if (!Number.isSafeInteger(finished.scalars.gmxpmod)) {
    return {
      ok: false,
      kind: "invalid",
      message: "The wizard XP balance is invalid.",
    };
  }
  return insertCharacter(finished);
}

/**
 * Save edits through the version-guarded `update_character` RPC. We re-fetch the
 * stored row server-side and merge the editable form fields onto it, so untouched
 * sections (pre*) are preserved. Raw inventory fields are shape-validated, not
 * catalog-normalized. A stale `expectedVersion` collapses to PT409 → conflict.
 *
 * `mech` follows the same presence rule as `campaign`: `undefined` leaves the
 * stored mech untouched (no key is sent), `null` removes it, and an object
 * replaces it after `mechSchema` validation. Only the caller's intent is sent;
 * the RPC enforces the version and ownership.
 */
export async function saveCharacter(
  id: string,
  expectedVersion: number,
  values: unknown,
  campaign?: { id: string | null },
  mech?: unknown,
): Promise<SaveResult> {
  const parsed = characterFormSchema.safeParse(values);
  if (!parsed.success) {
    return { ok: false, kind: "error", message: "Some fields are invalid." };
  }

  // Validate before it reaches Postgres: `(p_payload->>'campaign_id')::uuid` on a
  // malformed value raises 22P02, which classifyUpdateError maps to "unknown" — a
  // generic "Could not save" with no diagnosis. `campaign !== undefined` is the
  // single presence test in this path; there is deliberately no `??` anywhere.
  if (campaign !== undefined) {
    const parsedCampaign = z
      .object({ id: z.string().uuid().nullable() })
      .safeParse(campaign);
    if (!parsedCampaign.success) {
      return {
        ok: false,
        kind: "error",
        message: "Invalid campaign selection.",
      };
    }
  }

  // Same presence test for the mech: `mech !== undefined`, never `??`.
  let parsedMech: MechData | null | undefined;
  if (mech !== undefined) {
    if (mech === null) {
      parsedMech = null;
    } else {
      const parsedMechValue = mechSchema.safeParse(mech);
      if (!parsedMechValue.success) {
        return { ok: false, kind: "error", message: "Mech data is invalid." };
      }
      parsedMech = parsedMechValue.data;
    }
  }

  const supabase = await createClient();
  const { data: row, error: fetchError } = await supabase
    .from("characters")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchError || !row) {
    return { ok: false, kind: "error", message: "Character not found." };
  }

  const draft = formToDraft(rowToDraft(row), parsed.data);

  const { data, error } = await supabase.rpc("update_character", {
    p_id: id,
    p_expected_version: expectedVersion,
    p_payload: withMechPayload(draftToPayload(draft, campaign), parsedMech),
  });

  if (error) {
    const kind = classifyUpdateError(error);
    if (kind === "conflict") return { ok: false, kind: "conflict" };
    if (kind === "forbidden") {
      return {
        ok: false,
        kind: "forbidden",
        message: "You can't save to that campaign.",
      };
    }
    console.error("[characters] save failed:", error.code, error.message);
    return {
      ok: false,
      kind: "error",
      message: "Could not save. Please try again.",
    };
  }

  revalidatePath(`/characters/${id}`);
  revalidatePath("/dashboard");
  // A newly attached (or detached) character changes the campaign roster.
  revalidatePath("/campaigns", "layout");
  return { ok: true, version: data?.version ?? expectedVersion + 1 };
}

/** Delete a character (RLS allows the owner or the campaign GM). */
export async function deleteCharacter(id: string): Promise<void> {
  const supabase = await createClient();
  // RLS can filter out the target without returning a database error.
  const { count, error } = await supabase
    .from("characters")
    .delete({ count: "exact" })
    .eq("id", id);
  if (error || count !== 1) {
    if (error) {
      console.error("[characters] delete failed:", error.code, error.message);
    }
    redirect("/dashboard?error=delete");
  }
  revalidatePath("/dashboard");
  redirect("/dashboard");
}
