// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DashboardPage from "./page";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/app/(app)/characters/actions", () => ({
  createCharacter: vi.fn(),
  deleteCharacter: vi.fn(),
}));

const failure = { data: null, error: { message: "private database detail" } };
const empty = { data: [], error: null };
const pilot = { data: [{ id: "p1", name: "Pilot One" }], error: null };
type Result = typeof failure | { data: object[]; error: null };

async function renderDashboard(
  characters: Result,
  memberships: Result,
  searchParams: { error?: string | string[] } = {},
) {
  createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "characters" ? { order: () => characters } : memberships,
      }),
    }),
  });
  render(await DashboardPage({ searchParams: Promise.resolve(searchParams) }));
}

function expectRetry(section: RegExp) {
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toMatch(section);
  expect(document.body.textContent).not.toContain(failure.error.message);
  const retry = screen.getByRole("button", { name: /retry/i });
  const form = retry.closest("form");
  expect(form?.method).toBe("get");
  expect(form?.getAttribute("action")).toBe("/dashboard");
  const submit = vi.fn((event: Event) => event.preventDefault());
  form?.addEventListener("submit", submit);
  fireEvent.click(retry);
  expect(submit).toHaveBeenCalledOnce();
}

describe("DashboardPage", () => {
  it("keeps campaign links when characters fail to load", async () => {
    await renderDashboard(failure, {
      data: [{ role: "gm", campaigns: { id: "c1", name: "Frontier" } }],
      error: null,
    });

    expectRetry(/characters/i);
    expect(screen.queryByText(/no characters yet/i)).toBeNull();
    expect(
      screen.getByRole("link", { name: /Frontier/ }).getAttribute("href"),
    ).toBe("/campaigns/c1");
  });

  it("keeps character links when campaign membership fails to load", async () => {
    await renderDashboard(pilot, failure);

    expectRetry(/campaigns/i);
    expect(screen.queryByText(/not in any campaigns yet/i)).toBeNull();
    expect(
      screen.getByRole("link", { name: /Pilot One/ }).getAttribute("href"),
    ).toBe("/characters/p1");
  });

  it("shows both empty states when both queries succeed without rows", async () => {
    await renderDashboard(empty, empty);

    expect(screen.getByText(/no characters yet/i)).toBeTruthy();
    expect(screen.getByText(/not in any campaigns yet/i)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it.each([
    {
      error: "create",
      message: /could not create.*try again/i,
      retry: "Create blank character",
    },
    {
      error: "delete",
      message: /could not delete.*try.*again/i,
      retry: "Delete Pilot One",
    },
  ])(
    "shows a $error failure and keeps its retry control",
    async ({ error, message, retry }) => {
      await renderDashboard(pilot, empty, { error });

      expect(screen.getByRole("alert").textContent).toMatch(message);
      expect(screen.getByRole("button", { name: retry })).toHaveProperty(
        "disabled",
        false,
      );
      expect(screen.getByRole("link", { name: /Pilot One/ })).toBeTruthy();
    },
  );

  it.each([
    { kind: "unknown", error: "private query detail" },
    { kind: "repeated", error: ["create", "create"] },
    { kind: "mixed repeated", error: ["delete", "create"] },
  ])("ignores $kind error values", async ({ error }) => {
    await renderDashboard(empty, empty, { error });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.body.textContent).not.toContain("private query detail");
  });

  it("keeps the character load error and Retry button alongside an action error", async () => {
    await renderDashboard(failure, empty, { error: "create" });

    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts).toEqual([
      expect.stringMatching(/could not create/i),
      expect.stringMatching(/could not load your characters/i),
    ]);
    expect(
      screen.getByRole("button", {
        name: "Retry",
        description: /could not load your characters/i,
      }),
    ).toBeTruthy();
  });
});
