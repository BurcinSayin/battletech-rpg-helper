"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";
import { HudButton } from "./ui";

export type CombatBatchBarProps = {
  domain: "mech" | "personal";
  /** Local changes differ from stored values. */
  pending: boolean;
  /** An Apply is in flight. */
  applying: boolean;
  /** The character changed after this batch started. */
  stale: boolean;
  /** User-safe message from the last failed Apply. */
  error: string | null;
  /** "Reset all" would change something. */
  canReset: boolean;
  onApply: () => void;
  onDiscard: () => void;
  onReset?: () => void;
};

const barButton = "min-h-11 px-4";

/** Sticky status and actions for the active combat batch. */
export function CombatBatchBar({
  domain,
  pending,
  applying,
  stale,
  error,
  canReset,
  onApply,
  onDiscard,
  onReset,
}: CombatBatchBarProps) {
  const statusId = useId();
  const active = pending || applying || stale || error !== null;
  const personal = domain === "personal";
  const title = personal ? "Personal status" : "Mech damage";
  const showReset = !personal && onReset !== undefined && !stale;

  let message: string;
  if (stale) {
    message = personal
      ? "This character changed since you started marking personal status. These changes can't be applied. Discard them to load the latest version."
      : "This character changed since you started marking damage. These changes can't be applied. Discard them to load the latest version.";
  } else if (applying) {
    message = personal ? "Applying personal status…" : "Applying damage…";
  } else if (pending) {
    message = `${personal ? "Personal status" : "Damage"} changes not applied yet. Apply or discard them before you can Edit.`;
  } else {
    message = `${personal ? "Personal status" : "Damage"} is up to date.`;
  }

  return (
    <section
      aria-label={title}
      className={cn(
        "rounded-lg border p-3 transition-colors",
        active
          ? "sticky bottom-0 z-20 border-hud-amber/50 bg-hud-panel/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur"
          : "border-hud-line bg-hud-panel",
        stale && "border-hud-red/50",
      )}
    >
      <h3 className="mb-1 font-semibold">{title}</h3>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p
          id={statusId}
          role="status"
          className={cn(
            "flex items-start gap-2 text-sm",
            active ? "text-hud-text" : "text-hud-muted",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "mt-1.5 h-2 w-2 shrink-0 rounded-full",
              stale
                ? "bg-hud-red"
                : pending || applying
                  ? "animate-pulse bg-hud-amber"
                  : "bg-hud-green/70",
            )}
          />
          <span>{message}</span>
        </p>
        <div
          className={cn(
            "grid gap-2 sm:flex sm:shrink-0",
            showReset ? "grid-cols-3" : "grid-cols-2",
          )}
        >
          {showReset && (
            <HudButton
              type="button"
              variant="danger"
              aria-label="Reset all damage"
              className={barButton}
              disabled={!canReset || applying}
              onClick={onReset}
            >
              Reset all
            </HudButton>
          )}
          <HudButton
            type="button"
            variant="ghost"
            aria-label={
              personal
                ? "Discard personal status changes"
                : "Discard damage changes"
            }
            aria-describedby={stale ? statusId : undefined}
            className={barButton}
            disabled={(!pending && !stale) || applying}
            onClick={onDiscard}
          >
            {stale ? "Discard, load latest" : "Discard"}
          </HudButton>
          <HudButton
            type="button"
            variant="primary"
            aria-label={personal ? "Apply personal status" : "Apply damage"}
            className={barButton}
            disabled={!pending || applying || stale}
            onClick={onApply}
          >
            {applying ? "Applying…" : "Apply"}
          </HudButton>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-hud-red">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Edit-mode notice, shown above the mech editor when the base mech changed and
 * stored damage would be lost by the save (the database resets it).
 */
export function MechDamageResetWarning() {
  return (
    <div
      role="status"
      className="rounded-md border border-hud-amber/40 bg-hud-amber/10 p-3 text-sm"
    >
      <p className="font-medium text-hud-amber">
        <span aria-hidden="true">⚠ </span>Damage will reset
      </p>
      <p className="mt-1 text-hud-text">
        Saving this mech change resets its armor and structure damage, structure
        maxima, critical hits and heat. Pilot hits are kept.
      </p>
    </div>
  );
}
