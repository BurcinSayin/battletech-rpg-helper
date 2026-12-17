"use client";

import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
} from "react";
import {
  Controller,
  useFieldArray,
  useForm,
  type FieldErrors,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { BtccDraft } from "@/lib/btcc/types";
import {
  ATTRIBUTE_KEYS,
  catalogSkillNames,
  catalogTraitNames,
  catalogWarnings,
  characterFormSchema,
  computeXp,
  draftToForm,
  formToDraft,
  skillLevel,
  traitLevels,
  type CharacterFormValues,
} from "@/lib/characters";
import type { PersonalCombat } from "@/lib/characters/personal-combat";
import type { MechData } from "@/lib/mech/types";
import {
  emptyMechDamage,
  hasMechSpecificDamage,
  resetMechDamage,
  sameMechDamage,
  type MechDamage,
} from "@/lib/mech/damage";
import { saveCharacter } from "@/app/(app)/characters/actions";
import { CharacterSheet } from "@/components/characters/character-sheet";
import { MechTab, MechView } from "@/components/characters/mech-tab";
import { EquipmentTab } from "@/components/characters/equipment-tab";
import { CombatLoadout } from "@/components/characters/combat-loadout";
import { PersonalStatus } from "@/components/characters/personal-status";
import {
  CombatBatchBar,
  MechDamageResetWarning,
} from "@/components/characters/mech-damage-bar";
import { applyMechDamage } from "./mech-damage-actions";
import { applyPersonalCombat } from "./personal-combat-actions";
import { useCharacterRealtime } from "./use-character-realtime";
import { ConflictDialog } from "@/components/characters/conflict-dialog";
import { RemoteChangeBanner } from "@/components/characters/remote-change-banner";
import { CatalogWarningBanner } from "@/components/characters/warnings";
import {
  HudButton,
  Panel,
  Stepper,
  hudInput,
} from "@/components/characters/ui";

type CharacterSnapshot = {
  version: number;
  draft: BtccDraft;
  campaignId: string | null;
  mech: MechData | null;
  damage: MechDamage;
  personalCombat: PersonalCombat | null;
};

type CombatBatch =
  | {
      domain: "mech";
      baseVersion: number;
      mech: MechData | null;
      base: MechDamage;
      value: MechDamage;
    }
  | {
      domain: "personal";
      baseVersion: number;
      base: PersonalCombat;
      value: PersonalCombat;
    };

function samePersonalCombat(a: PersonalCombat, b: PersonalCombat): boolean {
  return (
    a.damage === b.damage &&
    a.conditions.length === b.conditions.length &&
    a.conditions.every((label, index) => label === b.conditions[index])
  );
}

function hasPendingChanges(batch: CombatBatch): boolean {
  return batch.domain === "mech"
    ? !sameMechDamage(batch.base, batch.value)
    : !samePersonalCombat(batch.base, batch.value);
}

type TabId = "sheet" | "equipment" | "mech";

const EMPTY_DAMAGE = emptyMechDamage();

export function CharacterEditor({
  id,
  version,
  draft,
  mech,
  mechDamage = EMPTY_DAMAGE,
  personalCombat,
  campaigns,
  campaignId,
  isOwner,
}: {
  id: string;
  version: number;
  draft: BtccDraft;
  mech: MechData | null;
  mechDamage?: MechDamage;
  personalCombat: PersonalCombat | null;
  campaigns: { id: string; name: string }[];
  campaignId: string | null;
  isOwner: boolean;
}) {
  const router = useRouter();
  const baseId = useId();
  const [snapshot, setSnapshot] = useState<CharacterSnapshot>({
    version,
    draft,
    campaignId,
    mech,
    damage: mechDamage,
    personalCombat,
  });
  const latestSnapshotRef = useRef(snapshot);
  const [isEditing, setIsEditing] = useState(false);
  const [inPlay, setInPlay] = useState(false);
  const [playMode, setPlayMode] = useState<"on-foot" | "in-mech" | null>(null);
  const focusMechTab = useRef(false);
  const previousInPlay = useRef(false);
  const playHeadingRef = useRef<HTMLHeadingElement>(null);
  const enterPlayRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<TabId>("sheet");
  // The unsaved mech draft. Lives outside RHF because MechTab is a controlled
  // component; it is re-seeded from the snapshot on every beginEdit.
  const [mechDraft, setMechDraft] = useState<MechData | null>(mech);
  const [isPending, startTransition] = useTransition();
  const [combatBatch, setCombatBatch] = useState<CombatBatch | null>(null);
  const [combatError, setCombatError] = useState<string | null>(null);
  const [combatConflict, setCombatConflict] = useState(false);
  const [isApplying, startCombatTransition] = useTransition();
  const [conditionInput, setConditionInput] = useState("");
  const [minimumSnapshotVersion, setMinimumSnapshotVersion] =
    useState<number | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [remoteVersion, setRemoteVersion] = useState<number | null>(null);
  const [dismissedRemoteVersion, setDismissedRemoteVersion] = useState<
    number | null
  >(null);
  const [selectedCampaign, setSelectedCampaign] = useState<string | null>(
    campaignId,
  );

  // Acknowledged versions suppress own-save echoes, but never rebase an edit.
  const [knownVersion, setKnownVersion] = useState(version);
  const requiredVersion = Math.max(
    knownVersion,
    remoteVersion ?? 0,
    minimumSnapshotVersion ?? 0,
  );
  const waitingForSnapshot = snapshot.version < requiredVersion;
  // Sheet Cancel/Reload still allows optimistic re-editing. A successful
  // write or stale combat Discard requires a complete row before any new edit.
  const waitingToEdit = minimumSnapshotVersion !== null && waitingForSnapshot;
  const pendingBatch =
    combatBatch && hasPendingChanges(combatBatch) ? combatBatch : null;
  const blockForCombat = pendingBatch !== null || isApplying;
  const combatStale =
    pendingBatch !== null &&
    !isApplying &&
    (combatConflict ||
      Math.max(snapshot.version, remoteVersion ?? 0) > pendingBatch.baseVersion);
  const viewMech =
    combatBatch?.domain === "mech" ? combatBatch.mech : snapshot.mech;
  const viewDamage =
    combatBatch?.domain === "mech" ? combatBatch.value : snapshot.damage;
  const viewPersonal =
    combatBatch?.domain === "personal"
      ? combatBatch.value
      : snapshot.personalCombat;
  const combatLocked =
    isEditing || isApplying || isPending || combatStale || waitingForSnapshot;
  const mechLockedByPersonal = pendingBatch?.domain === "personal";
  const personalLockedByMech = pendingBatch?.domain === "mech";
  const damageControlsDisabled = combatLocked || mechLockedByPersonal;
  const personalControlsDisabled = combatLocked || personalLockedByMech;

  useLayoutEffect(() => {
    if (minimumSnapshotVersion !== null && !waitingForSnapshot) {
      setMinimumSnapshotVersion(null);
    }
  }, [waitingForSnapshot, minimumSnapshotVersion]);

  // A layout effect, not a passive one: a passive effect can be deferred past a
  // later task, so a websocket message could read a stale `false` and refresh the
  // page mid-edit.
  const isEditingRef = useRef(isEditing);
  useLayoutEffect(() => {
    isEditingRef.current = isEditing;
  }, [isEditing]);

  useCharacterRealtime({
    id,
    version: knownVersion,
    onRemoteVersion: (next) => {
      if (next <= knownVersion) return;
      setRemoteVersion((current) => Math.max(current ?? 0, next));
      if (!isEditingRef.current) router.refresh();
    },
  });

  // The character sits in a campaign this user can no longer see: offer no way to
  // change it, and send no campaign argument on save.
  const campaignUnreadable =
    campaignId !== null && !campaigns.some((c) => c.id === campaignId);
  const campaignLocked = !isOwner || campaignUnreadable;

  const skillOptions = useMemo(() => catalogSkillNames(), []);
  const traitOptions = useMemo(() => catalogTraitNames(), []);

  const form = useForm<CharacterFormValues>({
    resolver: zodResolver(characterFormSchema),
    defaultValues: draftToForm(snapshot.draft),
  });
  const {
    control,
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = form;

  const adoptSnapshot = useCallback(
    (next: CharacterSnapshot): void => {
      setSnapshot(next);
      // A pending batch stays pinned to its original version and mech. Only an
      // acknowledged, non-pending placeholder can be replaced by fresh props.
      setCombatBatch((current) =>
        current &&
        !hasPendingChanges(current) &&
        next.version >= current.baseVersion
          ? null
          : current,
      );
      reset(draftToForm(next.draft));
      setSelectedCampaign(next.campaignId);
      setKnownVersion((current) => Math.max(current, next.version));
      setRemoteVersion((current) =>
        current !== null && current > next.version ? current : null,
      );
      setDismissedRemoteVersion((current) =>
        current !== null && current > next.version ? current : null,
      );
    },
    [reset],
  );

  const skills = useFieldArray({ control, name: "skills" });
  const traits = useFieldArray({ control, name: "traits" });

  useLayoutEffect(() => {
    if (previousInPlay.current === inPlay) return;
    previousInPlay.current = inPlay;
    if (inPlay) {
      playHeadingRef.current?.focus();
    } else if (focusMechTab.current) {
      focusMechTab.current = false;
      document.getElementById(tabIds(baseId, "mech").tab)?.focus();
    } else {
      enterPlayRef.current?.focus();
    }
  }, [inPlay, baseId]);

  useLayoutEffect(() => {
    if (version > latestSnapshotRef.current.version) {
      latestSnapshotRef.current = {
        version,
        draft,
        campaignId,
        mech,
        damage: mechDamage,
        personalCombat,
      };
    }
    const next = latestSnapshotRef.current;
    if (isEditing) {
      if (next.version > snapshot.version && next.version > knownVersion) {
        setRemoteVersion((current) => Math.max(current ?? 0, next.version));
      }
    } else if (
      next.version > snapshot.version &&
      next.version >= knownVersion
    ) {
      adoptSnapshot(next);
    }
  }, [
    version,
    draft,
    campaignId,
    mech,
    mechDamage,
    personalCombat,
    isEditing,
    snapshot.version,
    knownVersion,
    adoptSnapshot,
  ]);

  const liveDraft = isEditing
    ? formToDraft(snapshot.draft, watch())
    : snapshot.draft;
  const xp = computeXp(liveDraft);
  const warnings = catalogWarnings(liveDraft);

  const onSubmit = handleSubmit(
    (values) => {
      const baseVersion = snapshot.version;
      const submittedCampaign = selectedCampaign;
      // Send the mech only when the draft differs from the snapshot it was based
      // on. Unchanged (including "no mech, no mech edits") omits the key entirely,
      // so the stored mech is left alone by the RPC.
      const mechChanged = !sameMech(mechDraft, snapshot.mech);
      const submittedMech = mechDraft;
      setServerError(null);
      startTransition(async () => {
        const campaignArg = campaignLocked
          ? undefined
          : { id: submittedCampaign };
        const result = mechChanged
          ? await saveCharacter(
              id,
              baseVersion,
              values,
              campaignArg,
              submittedMech,
            )
          : campaignLocked
            ? await saveCharacter(id, baseVersion, values)
            : await saveCharacter(id, baseVersion, values, campaignArg);
        if (result.ok) {
          setMinimumSnapshotVersion(result.version);
          setKnownVersion((current) => Math.max(current, result.version));
          setRemoteVersion((current) =>
            current !== null && current > result.version ? current : null,
          );
          setServerError(null);
          setConflict(false);
          setDismissedRemoteVersion(null);
          isEditingRef.current = false;
          setIsEditing(false);
          // The saved mech arrives with the refreshed row (page props), exactly
          // like the saved fields; it is adopted with the snapshot below or by
          // the layout effect when the props land.
          const next = latestSnapshotRef.current;
          if (next.version >= result.version) adoptSnapshot(next);
          router.refresh();
        } else if (result.kind === "conflict") {
          setConflict(true);
        } else {
          setServerError(result.message);
        }
      });
    },
    (invalid) =>
      setTab(
        invalid.equip ||
          invalid.weapons ||
          invalid.equipLoc ||
          invalid.chrWeapons
          ? "equipment"
          : "sheet",
      ),
  );

  function openEquipment(): void {
    setTab("equipment");
    document.getElementById(tabIds(baseId, "equipment").tab)?.focus();
  }

  function beginEdit(): void {
    if (isPending || waitingToEdit || blockForCombat) return;
    reset(draftToForm(snapshot.draft));
    setSelectedCampaign(snapshot.campaignId);
    setMechDraft(snapshot.mech);
    setServerError(null);
    setConflict(false);
    setDismissedRemoteVersion(null);
    isEditingRef.current = true;
    setIsEditing(true);
  }

  function stageCombat(batch: CombatBatch): void {
    setCombatError(null);
    setCombatBatch(hasPendingChanges(batch) ? batch : null);
  }

  function changeDamage(value: MechDamage): void {
    if (damageControlsDisabled || snapshot.mech === null) return;
    stageCombat({
      ...(combatBatch?.domain === "mech"
        ? combatBatch
        : {
            domain: "mech",
            baseVersion: snapshot.version,
            mech: snapshot.mech,
            base: snapshot.damage,
          }),
      value,
    });
  }

  function changePersonal(value: PersonalCombat): void {
    if (personalControlsDisabled || snapshot.personalCombat === null) return;
    stageCombat({
      ...(combatBatch?.domain === "personal"
        ? combatBatch
        : {
            domain: "personal",
            baseVersion: snapshot.version,
            base: snapshot.personalCombat,
          }),
      value,
    });
  }

  function applyCombat(): void {
    if (!pendingBatch || combatLocked) return;
    const submitted = pendingBatch;
    setCombatError(null);
    startCombatTransition(async () => {
      let result;
      try {
        result =
          submitted.domain === "mech"
            ? await applyMechDamage(id, submitted.baseVersion, submitted.value)
            : await applyPersonalCombat(
                id,
                submitted.baseVersion,
                submitted.value,
              );
      } catch {
        setCombatError(
          "Could not confirm the update. Check your connection and try again.",
        );
        return;
      }
      if (!result.ok) {
        if (result.kind === "conflict") {
          setCombatConflict(true);
        } else {
          setCombatError(`${result.message} You can also retry Apply.`);
        }
        return;
      }

      const appliedVersion = result.version;
      setMinimumSnapshotVersion(appliedVersion);
      setKnownVersion((current) => Math.max(current, appliedVersion));
      setRemoteVersion((current) =>
        current !== null && current > appliedVersion ? current : null,
      );
      setCombatConflict(false);
      const next = latestSnapshotRef.current;
      if (next.version >= appliedVersion) {
        setCombatBatch(null);
        adoptSnapshot(next);
      } else {
        // Display the acknowledged value, but wait for the complete row to
        // seed another edit. In particular, its other domain may have changed.
        setCombatBatch(
          "damage" in result
            ? {
                domain: "mech",
                baseVersion: appliedVersion,
                mech: viewMech,
                base: result.damage,
                value: result.damage,
              }
            : {
                domain: "personal",
                baseVersion: appliedVersion,
                base: result.status,
                value: result.status,
              },
        );
      }
      router.refresh();
    });
  }

  function discardCombat(): void {
    if (!pendingBatch || isApplying) return;
    setCombatBatch(null);
    setCombatError(null);
    setCombatConflict(false);
    if (!combatStale) return;
    const minimum = Math.max(pendingBatch.baseVersion + 1, requiredVersion);
    const next = latestSnapshotRef.current;
    if (next.version >= minimum) {
      adoptSnapshot(next);
    } else {
      setMinimumSnapshotVersion(minimum);
      router.refresh();
    }
  }

  function finishEditing(reload: boolean): void {
    if (isPending) return;
    const latest = latestSnapshotRef.current;
    const next =
      latest.version > snapshot.version && latest.version >= knownVersion
        ? latest
        : snapshot;
    adoptSnapshot(next);
    setMechDraft(next.mech);
    setServerError(null);
    setConflict(false);
    setDismissedRemoteVersion(null);
    isEditingRef.current = false;
    setIsEditing(false);
    if (reload || (remoteVersion !== null && remoteVersion > latest.version)) {
      router.refresh();
    }
  }

  if (playMode === "in-mech" && !viewMech) setPlayMode("on-foot");

  const fullMech = !inPlay && tab === "mech";
  const resetDamage =
    fullMech && viewMech && !mechLockedByPersonal
      ? resetMechDamage(viewDamage)
      : null;
  const combatBar = (blockForCombat || (fullMech && viewMech)) && (
    <CombatBatchBar
      domain={pendingBatch?.domain ?? "mech"}
      pending={pendingBatch !== null}
      applying={isApplying}
      stale={combatStale}
      error={combatStale ? null : combatError}
      canReset={
        resetDamage !== null &&
        !damageControlsDisabled &&
        !sameMechDamage(resetDamage, viewDamage)
      }
      onApply={applyCombat}
      onDiscard={discardCombat}
      onReset={resetDamage ? () => changeDamage(resetDamage) : undefined}
    />
  );
  const mechView = (
    <>
      {viewMech && mechLockedByPersonal && (
        <p className="text-sm text-hud-amber">
          Apply or discard personal status before changing mech damage.
        </p>
      )}
      <MechView
        layout={inPlay ? "play" : "full"}
        mech={viewMech}
        pilot={snapshot.draft}
        damage={viewDamage}
        onDamageChange={viewMech === null ? undefined : changeDamage}
        controlsDisabled={damageControlsDisabled}
      />
    </>
  );
  const loadingSnapshot = waitingForSnapshot && !blockForCombat && (
    <div className="flex flex-wrap items-center gap-2 text-sm text-hud-muted">
      <p role="status">Loading latest character…</p>
      <HudButton type="button" onClick={() => router.refresh()}>
        Retry refresh
      </HudButton>
    </div>
  );

  if (!isEditing && inPlay) {
    return (
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1
            ref={playHeadingRef}
            tabIndex={-1}
            className="text-2xl font-semibold"
          >
            Play
          </h1>
          <HudButton type="button" onClick={() => setInPlay(false)}>
            Back to character
          </HudButton>
        </header>
        {loadingSnapshot}
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Play mode"
        >
          <HudButton
            type="button"
            variant={playMode === "on-foot" ? "primary" : "ghost"}
            aria-pressed={playMode === "on-foot"}
            onClick={() => setPlayMode("on-foot")}
          >
            On Foot
          </HudButton>
          <HudButton
            type="button"
            disabled={!viewMech}
            aria-describedby={!viewMech ? `${baseId}-no-mech` : undefined}
            variant={playMode === "in-mech" ? "primary" : "ghost"}
            aria-pressed={playMode === "in-mech"}
            onClick={() => setPlayMode("in-mech")}
          >
            In Mech
          </HudButton>
        </div>
        {!viewMech && (
          <p id={`${baseId}-no-mech`} className="text-sm text-hud-muted">
            Assign a mech to use In Mech.
          </p>
        )}
        {playMode === "in-mech" ? (
          <section aria-label="In Mech" className="space-y-3">
            {mechView}
            <HudButton
              type="button"
              onClick={() => {
                focusMechTab.current = true;
                setTab("mech");
                setInPlay(false);
              }}
            >
              Open full Mech tab
            </HudButton>
          </section>
        ) : (
          <section aria-labelledby={`${baseId}-on-foot`} className="space-y-3">
            <h2 id={`${baseId}-on-foot`} className="text-lg font-semibold">
              On Foot
            </h2>
            {viewPersonal && (
              <>
                {personalLockedByMech && (
                  <p className="text-sm text-hud-amber">
                    Apply or discard mech damage before changing personal status.
                  </p>
                )}
                <PersonalStatus
                  value={viewPersonal}
                  onChange={changePersonal}
                  disabled={personalControlsDisabled}
                  input={conditionInput}
                  onInputChange={setConditionInput}
                />
              </>
            )}
            <CombatLoadout value={snapshot.draft} pilot={snapshot.draft} />
          </section>
        )}
        {combatBar}
      </div>
    );
  }

  if (!isEditing) {
    const combatHintId = `${baseId}-combat-edit-hint`;
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <TabList baseId={baseId} value={tab} onChange={setTab} />
          <div className="flex flex-wrap items-center gap-2">
            {blockForCombat && (
              <span
                id={combatHintId}
                className="font-mono text-xs text-hud-amber"
              >
                {pendingBatch?.domain === "personal"
                  ? "Apply or discard personal status first"
                  : "Apply or discard damage first"}
              </span>
            )}
            {(waitingToEdit && !blockForCombat) || isPending ? (
              <HudButton variant="primary" disabled>
                Refreshing…
              </HudButton>
            ) : (
              <HudButton
                variant="primary"
                onClick={beginEdit}
                disabled={blockForCombat}
                aria-describedby={blockForCombat ? combatHintId : undefined}
              >
                Edit
              </HudButton>
            )}
            <HudButton
              ref={enterPlayRef}
              type="button"
              onClick={() => {
                setPlayMode(playMode ?? (viewMech ? "in-mech" : "on-foot"));
                setInPlay(true);
              }}
            >
              Enter Play
            </HudButton>
          </div>
        </div>
        {(waitingToEdit || fullMech) && loadingSnapshot}
        {/* Wrappers carry no display class so the `hidden` attribute applies. */}
        <div
          role="tabpanel"
          id={tabIds(baseId, "sheet").panel}
          aria-labelledby={tabIds(baseId, "sheet").tab}
          hidden={tab !== "sheet"}
        >
          <CharacterSheet
            draft={snapshot.draft}
            xp={xp}
            warnings={warnings}
            onOpenEquipment={openEquipment}
            // The header action lives in the tab bar so Edit stays reachable on
            // the Mech tab; an empty fragment suppresses the sheet's own button.
            actions={<></>}
          />
        </div>
        <div
          role="tabpanel"
          id={tabIds(baseId, "equipment").panel}
          aria-labelledby={tabIds(baseId, "equipment").tab}
          hidden={tab !== "equipment"}
        >
          <EquipmentTab value={snapshot.draft} />
        </div>
        <div
          role="tabpanel"
          id={tabIds(baseId, "mech").panel}
          aria-labelledby={tabIds(baseId, "mech").tab}
          hidden={tab !== "mech"}
        >
          {mechView}
          {fullMech && viewMech && mechLockedByPersonal && (
            <HudButton
              type="button"
              variant="danger"
              aria-label="Reset all damage"
              className="min-h-11"
              disabled
            >
              Reset all
            </HudButton>
          )}
          {fullMech && combatBar}
        </div>
        {!fullMech && combatBar}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {remoteVersion !== null &&
        remoteVersion > snapshot.version &&
        remoteVersion > (dismissedRemoteVersion ?? 0) && (
          <RemoteChangeBanner
            onReload={() => finishEditing(true)}
            onDismiss={() => setDismissedRemoteVersion(remoteVersion)}
          />
        )}
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-hud-text">Edit character</h1>
        <div className="flex gap-2">
          <HudButton
            type="button"
            variant="ghost"
            onClick={() => finishEditing(false)}
            disabled={isPending}
          >
            Cancel
          </HudButton>
          <HudButton type="submit" variant="primary" disabled={isPending}>
            {isPending ? "Saving…" : "Save"}
          </HudButton>
        </div>
      </header>

      {serverError && <p className="text-sm text-hud-red">{serverError}</p>}
      <CatalogWarningBanner warnings={warnings} />

      <TabList baseId={baseId} value={tab} onChange={setTab} />

      {/*
        Hidden, not unmounted: RHF fields and staged inventory inputs survive
        tab switches without committing or canceling the draft.
      */}
      <div
        role="tabpanel"
        id={tabIds(baseId, "sheet").panel}
        aria-labelledby={tabIds(baseId, "sheet").tab}
        hidden={tab !== "sheet"}
      >
        <div className="mb-4">
          <CombatLoadout value={liveDraft} onOpenEquipment={openEquipment} />
        </div>
        <fieldset
          disabled={isPending}
          className="grid min-w-0 gap-4 lg:grid-cols-2 lg:items-start"
        >
          <div className="flex flex-col gap-4">
            <Panel title="Experience">
              <dl className="flex items-baseline justify-between font-mono text-sm">
                <div className="flex items-baseline gap-2">
                  <dt className="text-xs text-hud-muted">Remaining XP</dt>
                  <dd className="text-hud-text">
                    {xp.remaining.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-baseline gap-2">
                  <dt className="text-xs text-hud-muted">Total XP</dt>
                  <dd className="text-hud-text">
                    {xp.budget.toLocaleString()}
                  </dd>
                </div>
              </dl>
              <p className="mt-2 font-mono text-xs text-hud-muted">
                attributes {xp.byCategory.attributes} · skills{" "}
                {xp.byCategory.skills} · traits {xp.byCategory.traits}
              </p>
            </Panel>

            <Panel title="Basic info">
              <div className="grid gap-3 sm:grid-cols-2">
                <Labeled label="Name" error={errors.scalars?.name?.message}>
                  <input className={hudInput} {...register("scalars.name")} />
                </Labeled>
                <Labeled label="Affiliation">
                  <input className={hudInput} {...register("scalars.aff")} />
                </Labeled>
                <Labeled label="Sub-affiliation">
                  <input className={hudInput} {...register("scalars.subaff")} />
                </Labeled>
                <Labeled label="Sex">
                  <input className={hudInput} {...register("scalars.sex")} />
                </Labeled>
                <Labeled label="Campaign">
                  <select
                    aria-label="Campaign"
                    className={hudInput}
                    disabled={campaignLocked}
                    value={selectedCampaign ?? ""}
                    onChange={(e) =>
                      setSelectedCampaign(e.target.value || null)
                    }
                  >
                    <option value="">No campaign</option>
                    {campaigns.map((campaign) => (
                      <option key={campaign.id} value={campaign.id}>
                        {campaign.name}
                      </option>
                    ))}
                  </select>
                  {!isOwner && (
                    <p className="mt-1 text-xs text-hud-muted">
                      Only the character&rsquo;s owner can change its campaign.
                    </p>
                  )}
                  {isOwner && campaignUnreadable && (
                    <p className="mt-1 text-xs text-hud-muted">
                      You&rsquo;re no longer in this character&rsquo;s campaign.
                    </p>
                  )}
                </Labeled>
              </div>
            </Panel>

            <Panel title="Attributes">
              <p className="mb-3 text-xs text-hud-muted">
                Raw attribute XP (100 XP per level).
              </p>
              <div className="grid grid-cols-2 gap-2">
                {ATTRIBUTE_KEYS.map((key) => (
                  <Controller
                    key={key}
                    control={control}
                    name={`attributes.${key}`}
                    render={({ field, fieldState }) => (
                      <Stepper
                        label={key}
                        name={field.name}
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        error={fieldState.error?.message}
                      />
                    )}
                  />
                ))}
              </div>
            </Panel>
          </div>

          <div className="flex flex-col gap-4">
            <Panel
              title="Skills"
              count={`${skills.fields.length} total`}
              action={
                <HudButton
                  type="button"
                  onClick={() => skills.append({ name: "", xp: 0 })}
                >
                  + Add skill
                </HudButton>
              }
            >
              <RowList
                fields={skills.fields}
                remove={skills.remove}
                register={register}
                name="skills"
                datalistId="skill-options"
                options={skillOptions}
                errors={errors.skills}
                levels={liveDraft.skills.map((row) =>
                  skillLevel(row.xp, liveDraft.traits),
                )}
              />
            </Panel>

            <Panel
              title="Traits"
              count={`${traits.fields.length} total`}
              action={
                <HudButton
                  type="button"
                  onClick={() => traits.append({ name: "", xp: 0 })}
                >
                  + Add trait
                </HudButton>
              }
            >
              <RowList
                fields={traits.fields}
                remove={traits.remove}
                register={register}
                name="traits"
                datalistId="trait-options"
                options={traitOptions}
                errors={errors.traits}
                levels={traitLevels(liveDraft.traits)}
              />
            </Panel>

            <Panel title="Vitals">
              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    ["age", "Age"],
                    ["height", "Height (cm)"],
                    ["weight", "Weight (kg)"],
                  ] as const
                ).map(([key, label]) => {
                  const error = errors.scalars?.[key];
                  const errorId = `${baseId}-${key}-error`;
                  return (
                    <div key={key} className="space-y-1">
                      <Labeled label={label}>
                        <input
                          type="number"
                          aria-invalid={error ? true : undefined}
                          aria-describedby={
                            error?.message ? errorId : undefined
                          }
                          className={cn(hudInput, error && "border-hud-red/60")}
                          {...register(`scalars.${key}`, {
                            valueAsNumber: true,
                          })}
                        />
                      </Labeled>
                      {error?.message && (
                        <p id={errorId} className="text-xs text-hud-red">
                          {error.message}
                        </p>
                      )}
                    </div>
                  );
                })}
                <Labeled label="Hair">
                  <input
                    className={hudInput}
                    {...register("scalars.haircolor")}
                  />
                </Labeled>
                <Labeled label="Eyes">
                  <input
                    className={hudInput}
                    {...register("scalars.eyecolor")}
                  />
                </Labeled>
              </div>
            </Panel>

            <Panel title="Notes">
              <textarea
                rows={6}
                className={`${hudInput} resize-y font-mono`}
                {...register("notes")}
              />
            </Panel>
          </div>
        </fieldset>
      </div>

      <div
        role="tabpanel"
        id={tabIds(baseId, "equipment").panel}
        aria-labelledby={tabIds(baseId, "equipment").tab}
        hidden={tab !== "equipment"}
      >
        {(errors.equip ||
          errors.weapons ||
          errors.equipLoc ||
          errors.chrWeapons) && (
          <p role="alert" className="mb-3 text-sm text-hud-red">
            Inventory fields are invalid. Reload the character or correct the
            inventory before saving.
          </p>
        )}
        <EquipmentTab
          value={liveDraft}
          disabled={isPending}
          onChange={(next) => {
            const options = { shouldDirty: true, shouldValidate: true };
            setValue("equip", next.equip, options);
            setValue("weapons", next.weapons, options);
            setValue("equipLoc", next.equipLoc, options);
            setValue("chrWeapons", next.chrWeapons, options);
          }}
        />
      </div>

      <div
        role="tabpanel"
        id={tabIds(baseId, "mech").panel}
        aria-labelledby={tabIds(baseId, "mech").tab}
        hidden={tab !== "mech"}
      >
        {snapshot.mech !== null &&
          !sameMech(mechDraft, snapshot.mech) &&
          hasMechSpecificDamage(snapshot.damage) && <MechDamageResetWarning />}
        <MechTab
          value={mechDraft}
          onChange={setMechDraft}
          disabled={isPending}
        />
      </div>

      {conflict && (
        <ConflictDialog
          onReload={() => finishEditing(true)}
          onKeepEditing={() => setConflict(false)}
        />
      )}
    </form>
  );
}

function tabIds(baseId: string, tab: TabId) {
  return { tab: `${baseId}-tab-${tab}`, panel: `${baseId}-panel-${tab}` };
}

const TAB_IDS: readonly TabId[] = ["sheet", "equipment", "mech"];
const TAB_LABELS: Record<TabId, string> = {
  sheet: "Sheet",
  equipment: "Equipment",
  mech: "Mech",
};

/** Roving tabindex with arrow/Home/End keys (WAI-ARIA tabs). */
function TabList({
  baseId,
  value,
  onChange,
}: {
  baseId: string;
  value: TabId;
  onChange: (next: TabId) => void;
}) {
  const buttons = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const last = TAB_IDS.length - 1;
    const current = TAB_IDS.indexOf(value);
    let target: number;
    switch (event.key) {
      case "ArrowRight":
        target = current === last ? 0 : current + 1;
        break;
      case "ArrowLeft":
        target = current === 0 ? last : current - 1;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = TAB_IDS[target];
    if (next === undefined) return;
    onChange(next);
    buttons.current[next]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Character sections"
      onKeyDown={onKeyDown}
      className="flex w-full min-w-0 flex-1 gap-1 border-b border-hud-line sm:w-auto sm:flex-none"
    >
      {TAB_IDS.map((tab) => {
        const selected = tab === value;
        return (
          <button
            key={tab}
            ref={(element) => {
              buttons.current[tab] = element;
            }}
            type="button"
            role="tab"
            id={tabIds(baseId, tab).tab}
            aria-controls={tabIds(baseId, tab).panel}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab)}
            className={cn(
              "-mb-px min-h-11 flex-1 border-b-2 px-4 font-mono text-xs uppercase tracking-[0.2em] transition sm:flex-none",
              selected
                ? "border-hud-amber text-hud-amber"
                : "border-transparent text-hud-muted hover:text-hud-text",
            )}
          >
            {TAB_LABELS[tab]}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Structural equality for the mech draft vs. its snapshot. Object keys whose
 * value is `undefined` count as absent (an optional field left unset).
 */
function sameMech(a: MechData | null, b: MechData | null): boolean {
  return jsonEqual(a, b);
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    return a.length === b.length && a.every((item, i) => jsonEqual(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left).filter((k) => left[k] !== undefined);
  const rightKeys = Object.keys(right).filter((k) => right[k] !== undefined);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((k) => jsonEqual(left[k], right[k]))
  );
}

function Labeled({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-xs uppercase tracking-widest text-hud-muted">
        {label}
      </span>
      {children}
      {error && <span className="text-xs text-hud-red">{error}</span>}
    </label>
  );
}

type RowListProps = {
  fields: { id: string }[];
  remove: (index: number) => void;
  register: ReturnType<typeof useForm<CharacterFormValues>>["register"];
  name: "skills" | "traits";
  datalistId: string;
  options: string[];
  errors?: FieldErrors<CharacterFormValues>["skills" | "traits"];
  levels?: number[];
};

function RowList({
  fields,
  remove,
  register,
  name,
  datalistId,
  options,
  errors,
  levels,
}: RowListProps) {
  if (fields.length === 0) {
    return <p className="text-sm text-hud-muted">None yet — use “+ Add”.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <datalist id={datalistId}>
        {options.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
      {fields.map((field, index) => {
        const rowErrors = errors?.[index];
        const xpErrorId = `${datalistId}-${field.id}-xp-error`;
        return (
          <div key={field.id} className="flex flex-wrap items-center gap-2">
            <input
              list={datalistId}
              placeholder="Name"
              className={cn(hudInput, "min-w-0 flex-1 basis-32")}
              {...register(`${name}.${index}.name`)}
            />
            <input
              type="number"
              aria-label="XP"
              aria-invalid={rowErrors?.xp ? true : undefined}
              aria-describedby={rowErrors?.xp?.message ? xpErrorId : undefined}
              className={cn(
                hudInput,
                "w-24",
                rowErrors?.xp && "border-hud-red/60",
              )}
              {...register(`${name}.${index}.xp`, { valueAsNumber: true })}
            />
            {levels && (
              <span
                className={cn(
                  "whitespace-nowrap font-mono text-sm",
                  name === "skills" || levels[index] === 0
                    ? "text-hud-muted"
                    : levels[index] > 0
                      ? "text-hud-green"
                      : "text-hud-red",
                )}
              >
                {name === "skills"
                  ? `Level ${levels[index]}`
                  : `${levels[index] > 0 ? "+" : ""}${levels[index]} TP`}
              </span>
            )}
            <button
              type="button"
              aria-label="Remove"
              onClick={() => remove(index)}
              className="h-9 w-9 shrink-0 rounded border border-hud-line text-hud-muted hover:border-hud-red hover:text-hud-red"
            >
              ✕
            </button>
            {rowErrors?.name?.message && (
              <span className="text-xs text-hud-red">
                {rowErrors.name.message}
              </span>
            )}
            {rowErrors?.xp?.message && (
              <p id={xpErrorId} className="basis-full text-xs text-hud-red">
                {rowErrors.xp.message}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
