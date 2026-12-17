import {
  useId,
  type ButtonHTMLAttributes,
  type ComponentPropsWithRef,
  type ReactNode,
  type RefAttributes,
} from "react";
import { cn } from "@/lib/utils";

/** Shared input styling for the dark HUD editor (mirrors auth's `fieldClass`). */
export const hudInput =
  "w-full rounded-md border border-hud-line bg-hud-raised px-3 py-2 text-sm text-hud-text outline-none transition [color-scheme:dark] placeholder:text-hud-muted focus:border-hud-amber/60";

/** A `// SECTION` panel with an optional count/action in the header. */
export function Panel({
  title,
  count,
  action,
  children,
  className,
}: {
  title: string;
  count?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("rounded-lg border border-hud-line bg-hud-panel p-4", className)}
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-[0.2em] text-hud-muted">
          {`// ${title}`}
        </h2>
        <div className="flex items-center gap-3">
          {count != null && (
            <span className="font-mono text-xs text-hud-muted">{count}</span>
          )}
          {action}
        </div>
      </header>
      {children}
    </section>
  );
}

type Variant = "primary" | "ghost" | "danger";

const variantClass: Record<Variant, string> = {
  primary: "bg-hud-amber text-hud-bg hover:brightness-110",
  ghost: "border border-hud-line text-hud-text hover:border-hud-muted",
  danger: "border border-hud-red/40 text-hud-red hover:bg-hud-red/10",
};

export function HudButton({
  variant = "ghost",
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> &
  RefAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      className={cn(
        "rounded-md px-3 py-2 text-xs font-medium uppercase tracking-wider transition disabled:opacity-50",
        variantClass[variant],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

const stepButton =
  "flex h-11 min-w-11 items-center justify-center rounded-md border border-hud-line bg-hud-bg/40 font-mono text-lg leading-none text-hud-text transition hover:border-hud-amber hover:text-hud-amber active:scale-95 disabled:pointer-events-none disabled:opacity-30";

/** 44px square +/- control. */
export function StepButtons({
  minusLabel,
  plusLabel,
  onMinus,
  onPlus,
  minusDisabled,
  plusDisabled,
  className,
}: {
  minusLabel: string;
  plusLabel: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled: boolean;
  plusDisabled: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-2 gap-1.5", className)}>
      <button
        type="button"
        aria-label={minusLabel}
        disabled={minusDisabled}
        onClick={onMinus}
        className={stepButton}
      >
        −
      </button>
      <button
        type="button"
        aria-label={plusLabel}
        disabled={plusDisabled}
        onClick={onPlus}
        className={stepButton}
      >
        +
      </button>
    </div>
  );
}

/** A labelled +/- numeric stepper used for the 8 attributes. */
export function Stepper({
  label,
  value,
  onChange,
  step = 5,
  min = 0,
  error,
  ...inputProps
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  step?: number;
  min?: number;
  error?: string;
} & Pick<ComponentPropsWithRef<"input">, "name" | "onBlur" | "ref">) {
  const errorId = useId();
  return (
    <div
      className={cn(
        "rounded-md border bg-hud-raised p-3",
        error ? "border-hud-red/60" : "border-hud-line",
      )}
    >
      <span className="font-mono text-xs uppercase tracking-widest text-hud-muted">
        {label}
      </span>
      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={() => onChange(Math.max(min, value - step))}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-hud-line text-hud-muted hover:border-hud-amber hover:text-hud-amber"
        >
          −
        </button>
        <input
          type="number"
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={Number.isFinite(value) ? value : 0}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-0 flex-1 rounded-sm bg-transparent text-center font-mono text-lg text-hud-text outline-none [appearance:textfield] focus-visible:ring-1 focus-visible:ring-hud-amber/60 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          {...inputProps}
        />
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={() => onChange(value + step)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-hud-line text-hud-muted hover:border-hud-amber hover:text-hud-amber"
        >
          +
        </button>
      </div>
      {error && (
        <p id={errorId} className="mt-2 text-xs text-hud-red">
          {error}
        </p>
      )}
    </div>
  );
}
