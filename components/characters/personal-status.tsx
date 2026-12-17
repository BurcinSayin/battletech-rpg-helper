import { useId, useState } from "react";
import {
  personalCombatSchema,
  type PersonalCombat,
} from "@/lib/characters/personal-combat";
import { HudButton, Panel, StepButtons, hudInput } from "./ui";

const conditionLimit = 12;
const conditionErrors = {
  limit: `Remove a condition before adding another. The limit is ${conditionLimit}.`,
  label:
    "Enter a nonblank, single-line condition with at most 64 characters and no control characters.",
};

export function PersonalStatus({
  value,
  onChange,
  disabled,
  input,
  onInputChange,
}: {
  value: PersonalCombat;
  onChange: (next: PersonalCombat) => void;
  disabled: boolean;
  input: string;
  onInputChange: (text: string) => void;
}) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [addError, setAddError] = useState<keyof typeof conditionErrors | null>(
    null,
  );
  const atConditionLimit = value.conditions.length >= conditionLimit;
  const error =
    addError && (addError !== "limit" || atConditionLimit)
      ? conditionErrors[addError]
      : null;

  function step(delta: -1 | 1): void {
    const damage = value.damage + delta;
    if (!disabled && damage >= 0 && damage <= 999) {
      onChange({ ...value, damage });
    }
  }

  function addCondition(): void {
    if (disabled) return;
    // Scan only the edges so long runs of internal spaces don't slow trimming.
    let start = 0;
    let end = input.length;
    while (start < end && input[start] === " ") start++;
    while (end > start && input[end - 1] === " ") end--;
    const label = input.slice(start, end);
    const next = { ...value, conditions: [...value.conditions, label] };
    if (!personalCombatSchema.safeParse(next).success) {
      setAddError(atConditionLimit ? "limit" : "label");
      return;
    }
    onChange(next);
    onInputChange("");
    setAddError(null);
  }

  return (
    <Panel title="Personal status" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-sm">
          Personal damage: <strong>{value.damage}</strong>
        </p>
        <StepButtons
          minusLabel="Decrease personal damage"
          plusLabel="Increase personal damage"
          onMinus={() => step(-1)}
          onPlus={() => step(1)}
          minusDisabled={disabled || value.damage === 0}
          plusDisabled={disabled || value.damage === 999}
        />
      </div>
      {value.conditions.length > 0 && (
        <ol aria-label="Conditions" className="list-decimal space-y-1 pl-6">
          {value.conditions.map((label, index) => (
            <li key={index}>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 whitespace-pre-wrap break-words">
                  {label}
                </span>
                <HudButton
                  type="button"
                  aria-label={`Remove ${label} (condition ${index + 1})`}
                  className="min-h-11"
                  disabled={disabled}
                  onClick={() => {
                    if (!disabled) {
                      onChange({
                        ...value,
                        conditions: value.conditions.filter(
                          (_, i) => i !== index,
                        ),
                      });
                    }
                  }}
                >
                  Remove
                </HudButton>
              </div>
            </li>
          ))}
        </ol>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          addCondition();
        }}
        className="space-y-1"
      >
        <label htmlFor={inputId} className="text-sm">
          Condition
        </label>
        <div className="flex items-center gap-2">
          <input
            id={inputId}
            className={hudInput}
            value={input}
            disabled={disabled}
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              if (disabled) return;
              onInputChange(event.target.value);
              setAddError(null);
            }}
          />
          <HudButton type="submit" disabled={disabled} className="min-h-11">
            Add
          </HudButton>
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-hud-red">
            {error}
          </p>
        )}
      </form>
    </Panel>
  );
}
