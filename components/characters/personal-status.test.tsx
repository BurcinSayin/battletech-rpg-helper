// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PersonalCombat } from "@/lib/characters/personal-combat";
import { PersonalStatus } from "./personal-status";

afterEach(cleanup);

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Condition" });
const minus = () => button("Decrease personal damage");
const plus = () => button("Increase personal damage");
const damage = () => screen.getByText("Personal damage:").textContent;
const labels = () =>
  screen.queryAllByRole("listitem").map((item) => item.querySelector("span")!.textContent);

function mount({ damage = 0, conditions = [] }: Partial<PersonalCombat> = {}, disabled = false) {
  function Harness() {
    const [value, setValue] = useState({ damage, conditions });
    const [raw, setRaw] = useState("");
    return (
      <PersonalStatus
        value={value}
        onChange={setValue}
        disabled={disabled}
        input={raw}
        onInputChange={setRaw}
      />
    );
  }
  render(<Harness />);
}

function typeLabel(value: string) {
  fireEvent.change(input(), { target: { value } });
}

function addLabel(value: string) {
  typeLabel(value);
  fireEvent.click(button("Add"));
}

describe("PersonalStatus", () => {
  it.each([0, 999])("steps by one without exceeding the %i boundary", (start) => {
    mount({ damage: start });
    const bounded = start === 0 ? minus : plus;
    const other = start === 0 ? plus : minus;
    expect(bounded().disabled).toBe(true);
    fireEvent.click(bounded());
    expect(damage()).toBe(`Personal damage: ${start}`);
    fireEvent.click(other());
    expect(damage()).toBe(`Personal damage: ${start === 0 ? 1 : 998}`);
    fireEvent.click(bounded());
    expect(damage()).toBe(`Personal damage: ${start}`);
  });

  it("adds from form submission, trims only ASCII spaces, and preserves order", () => {
    mount({ conditions: ["Already there"] });
    typeLabel("  Knocked  down  ");
    expect(labels()).toEqual(["Already there"]);
    const submit = fireEvent.submit(input().form!);
    expect(submit).toBe(false);
    expect(input().value).toBe("");
    addLabel(" \u00a0Shaken\u2003 ");
    expect(labels()).toEqual([
      "Already there",
      "Knocked  down",
      "\u00a0Shaken\u2003",
    ]);
  });

  it.each(["", "   ", "\u00a0\u2003", "In\tvalid", "💥".repeat(65)])(
    "keeps invalid input %j with a linked error and leaves conditions unchanged",
    (raw) => {
      mount({ conditions: ["Prone"] });
      addLabel(raw);
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toMatch(/nonblank.*single-line.*64/);
      expect(input().getAttribute("aria-describedby")).toBe(alert.id);
      expect(input().value).toBe(raw);
      expect(labels()).toEqual(["Prone"]);
      typeLabel("Shaken");
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(button("Add"));
      expect(labels()).toEqual(["Prone", "Shaken"]);
    },
  );

  it("rejects a long run of internal spaces without changing staged conditions", () => {
    mount({ conditions: ["Prone"] });
    const raw = `a${" ".repeat(40_000)}b`;
    addLabel(raw);
    expect(screen.getByRole("alert").textContent).toMatch(/at most 64/);
    expect(input().value).toBe(raw);
    expect(labels()).toEqual(["Prone"]);
  });

  it("accepts a 64-code-point 12th condition and allows retry after removing one", () => {
    const existing = Array.from({ length: 11 }, (_, i) => `Condition ${i + 1}`);
    const astral = "💥".repeat(64);
    mount({ conditions: existing });
    addLabel(astral);
    expect(labels()).toEqual([...existing, astral]);
    expect(input().value).toBe("");
    addLabel("  One too many  ");
    expect(screen.getByRole("alert").textContent).toContain("limit is 12");
    expect(input().value).toBe("  One too many  ");
    expect(labels()).toEqual([...existing, astral]);

    fireEvent.click(button("Remove Condition 1 (condition 1)"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input().getAttribute("aria-invalid")).toBe("false");
    expect(input().hasAttribute("aria-describedby")).toBe(false);
    expect(input().value).toBe("  One too many  ");

    fireEvent.click(button("Add"));
    expect(labels()).toEqual([...existing.slice(1), astral, "One too many"]);
    expect(input().value).toBe("");
  });

  it("keeps a label validation error when a condition is removed", () => {
    mount({ conditions: ["Prone"] });
    addLabel("   ");

    fireEvent.click(button("Remove Prone (condition 1)"));

    expect(screen.getByRole("alert").textContent).toContain("nonblank");
    expect(input().value).toBe("   ");
    expect(labels()).toEqual([]);
  });

  it("removes only the selected duplicate", () => {
    mount({ conditions: ["Prone", "Shaken", "Prone"] });
    const list = within(screen.getByRole("list", { name: "Conditions" }));
    fireEvent.click(list.getByRole("button", { name: "Remove Prone (condition 3)" }));
    expect(labels()).toEqual(["Prone", "Shaken"]);
  });

  it("disables all mutations and ignores direct submits when locked", () => {
    mount({ damage: 2, conditions: ["Prone"] }, true);
    const controls = [minus(), plus(), button("Remove Prone (condition 1)"), button("Add")];
    for (const control of controls) {
      expect(control.disabled).toBe(true);
      fireEvent.click(control);
    }
    expect(input().disabled).toBe(true);
    fireEvent.submit(input().form!);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(labels()).toEqual(["Prone"]);
    expect(damage()).toBe("Personal damage: 2");
  });
});
