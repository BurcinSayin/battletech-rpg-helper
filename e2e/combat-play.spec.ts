import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

// Requires local Supabase running (`npx supabase start`) with all migrations
// applied (including 20261126121900_character_personal_combat), email
// confirmations disabled, and realtime enabled. Uses only bundled local rules
// catalogs and manual mech entry — zero external catalog downloads or mocks.
const PASSWORD = "secret123";
const PERSONAL_STALE =
  "This character changed since you started marking personal status. These changes can't be applied. Discard them to load the latest version.";

function trackExternalRequests(page: Page): string[] {
  const external: string[] = [];
  page.on("request", (request) => {
    try {
      const url = new URL(request.url());
      if (
        (url.protocol === "http:" ||
          url.protocol === "https:" ||
          url.protocol === "ws:" ||
          url.protocol === "wss:") &&
        url.hostname !== "localhost" &&
        url.hostname !== "127.0.0.1"
      ) {
        external.push(request.url());
      }
    } catch {
      // Ignore data:/blob: URLs.
    }
  });
  return external;
}

async function signUp(page: Page, tag: string): Promise<void> {
  const rand = Math.random().toString(36).slice(2, 8);
  await page.goto("/signup");
  await page
    .getByLabel("Email")
    .fill(`e2e+combat-play-${tag}-${Date.now()}-${rand}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
}

async function createBlankCharacter(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Create blank character" }).click();
  await expect(page).toHaveURL(/\/characters\/[0-9a-f-]+$/, {
    timeout: 30_000,
  });
  await expect(
    page.getByRole("heading", { name: "New Character" }),
  ).toBeVisible({
    timeout: 30_000,
  });
  return new URL(page.url()).pathname;
}

// Idempotent hydration retries; never retry a combat state mutation tap.
async function enterEdit(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Edit character" }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

async function openTab(
  page: Page,
  name: "Sheet" | "Equipment" | "Mech",
): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  await expect(async () => {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
}

async function save(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit", exact: true }),
  ).toBeEnabled({
    timeout: 30_000,
  });
}

async function enterPlay(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByRole("button", { name: "Enter Play", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Play", level: 1 }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(
    page.getByRole("heading", { name: "Play", level: 1 }),
  ).toBeFocused();
}

async function configurePersonalLoadoutAndSkill(
  page: Page,
  options: { name: string; campaignName?: string },
): Promise<void> {
  await openTab(page, "Sheet");
  await page.getByLabel("Name", { exact: true }).fill(options.name);
  if (options.campaignName) {
    await page
      .getByLabel("Campaign")
      .selectOption({ label: options.campaignName });
  }

  const skills = page.locator("section", { hasText: "// SKILLS" });
  await skills.getByRole("button", { name: "+ Add skill" }).click();
  await skills.getByPlaceholder("Name").fill("Small Arms");
  await skills.getByLabel("XP").fill("80");

  await openTab(page, "Equipment");
  const equipPanel = page.getByRole("tabpanel", { name: "Equipment" });

  await equipPanel.getByLabel("Catalog filter").selectOption("weapons");
  await equipPanel
    .getByRole("combobox", { name: "Search equipment catalog" })
    .fill("AUTO-PISTOL");
  await page
    .getByRole("option", { name: /^AUTO-PISTOL\s+Weapon catalog\b/ })
    .click();
  await equipPanel
    .getByRole("button", { name: "Add item", exact: true })
    .click();
  await equipPanel
    .getByRole("button", { name: "Details for AUTO-PISTOL", exact: true })
    .click();
  await equipPanel
    .getByRole("button", { name: "Ready weapon", exact: true })
    .click();

  await equipPanel.getByLabel("Catalog filter").selectOption("armor");
  await equipPanel
    .getByRole("combobox", { name: "Search equipment catalog" })
    .fill("FLAK HELMET");
  await page.getByRole("option", { name: /^HELMETS \/ FLAK HELMET\b/ }).click();
  await equipPanel
    .getByRole("button", { name: "Add item", exact: true })
    .click();
  await equipPanel
    .getByRole("button", {
      name: "Details for HELMETS / FLAK HELMET",
      exact: true,
    })
    .click();
  await equipPanel.getByRole("checkbox", { name: "Head", exact: true }).check();
  await equipPanel
    .getByRole("button", { name: "Apply armor placement", exact: true })
    .click();
}

async function configureManualMech(page: Page): Promise<void> {
  await openTab(page, "Mech");
  const panel = page.getByRole("tabpanel", { name: "Mech" });
  await panel.getByRole("button", { name: "Add mech manually" }).click();
  await panel.getByLabel("Chassis", { exact: true }).fill("Centurion");
  await panel.getByLabel("Model", { exact: true }).fill("CN9-A");
  await panel.getByLabel("Mass", { exact: true }).fill("50");
  await panel.getByLabel("Heat sinks", { exact: true }).fill("10 Single");
  await panel.getByLabel("Armor CT", { exact: true }).fill("10");
  await panel.getByRole("button", { name: "Add weapon" }).click();
  await panel
    .getByLabel("Weapon 1 name", { exact: true })
    .fill("(IS) Medium Laser");
  await panel
    .getByLabel("Weapon 1 location", { exact: true })
    .fill("Right Arm");
}

function heatValue(root: Locator, page: Page): Locator {
  return root
    .locator("section")
    .filter({
      has: page.getByRole("button", { name: "Increase heat", exact: true }),
    })
    .last()
    .getByText("Heat", { exact: true })
    .locator("..")
    .locator(":scope > span")
    .nth(1);
}

function armorCard(root: Locator, page: Page, buttonName: string): Locator {
  return root.getByRole("listitem").filter({
    has: page.getByRole("button", { name: buttonName, exact: true }),
  });
}

async function applyInPlay(
  page: Page,
  domain: "personal" | "mech",
): Promise<void> {
  const label =
    domain === "personal" ? "Apply personal status" : "Apply damage";
  const applyButton = page.getByRole("button", { name: label, exact: true });
  await applyButton.click();
  await expect(applyButton).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Loading latest character…")).toHaveCount(0, {
    timeout: 30_000,
  });
}

async function assertWithinViewportWidth(
  page: Page,
  target: Locator,
  label: string,
): Promise<void> {
  const box = await target.boundingBox();
  const width = page.viewportSize()!.width;
  expect(box, label).not.toBeNull();
  expect(box!.x, `${label} left`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} right`).toBeLessThanOrEqual(width + 1);
}

async function assertTouchTarget(
  page: Page,
  target: Locator,
  label: string,
): Promise<void> {
  await assertWithinViewportWidth(page, target, label);
  const box = await target.boundingBox();
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
}

// Wait for the real postgres_changes join acknowledgement before the peer
// context writes; hydration alone does not guarantee an active subscription.
function observeRealtimeJoin(
  page: Page,
  characterPath: string,
): () => Promise<void> {
  let joined = false;
  const id = characterPath.split("/").at(-1)!;
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      try {
        const frame = JSON.parse(String(payload)) as
          | {
              topic: string;
              event: string;
              payload: {
                status?: string;
                response?: { postgres_changes?: unknown[] };
              };
            }
          | [
              unknown,
              unknown,
              string,
              string,
              { status?: string; response?: { postgres_changes?: unknown[] } },
            ];
        const [topic, event, message] = Array.isArray(frame)
          ? [frame[2], frame[3], frame[4]]
          : [frame.topic, frame.event, frame.payload];
        if (
          topic?.includes(`character:${id}:`) &&
          event === "phx_reply" &&
          message?.status === "ok" &&
          (message.response?.postgres_changes?.length ?? 0) > 0
        ) {
          joined = true;
        }
      } catch {
        // Non-JSON frames are irrelevant; never log auth-bearing frames.
      }
    });
  });
  return async () => {
    await expect
      .poll(() => joined, {
        timeout: 30_000,
        message: "authenticated character realtime subscription",
      })
      .toBe(true);
  };
}

async function createIsolatedSession(
  browser: Browser,
  testInfo: TestInfo,
  tag: string,
): Promise<{
  context: BrowserContext;
  page: Page;
  externalRequests: string[];
}> {
  const context = await browser.newContext({ ...testInfo.project.use });
  const page = await context.newPage();
  const externalRequests = trackExternalRequests(page);
  await signUp(page, tag);
  return { context, page, externalRequests };
}

test("complete combat turn on desktop and phone: no-mech Play, personal loadout/status, mech firing/damage, focus, and phone ergonomics", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const externalRequests = trackExternalRequests(page);
  const mobile = (page.viewportSize()?.width ?? 1280) < 1024;

  await signUp(page, "turn");
  await createBlankCharacter(page);
  await enterEdit(page);
  await configurePersonalLoadoutAndSkill(page, { name: "Combat Pilot" });
  await save(page);

  // 1. Entering Play with no mech assigned defaults to On Foot and disables In Mech.
  await enterPlay(page);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  const modeGroup = page.getByRole("group", { name: "Play mode" });
  const onFootButton = modeGroup.getByRole("button", {
    name: "On Foot",
    exact: true,
  });
  const inMechButton = modeGroup.getByRole("button", {
    name: "In Mech",
    exact: true,
  });
  await expect(onFootButton).toBeEnabled();
  await expect(onFootButton).toHaveAttribute("aria-pressed", "true");
  await expect(inMechButton).toBeDisabled();
  await expect(inMechButton).toHaveAttribute("aria-pressed", "false");
  const noMechHintId = await inMechButton.getAttribute("aria-describedby");
  expect(noMechHintId).toBeTruthy();
  await expect(page.locator(`[id="${noMechHintId}"]`)).toHaveText(
    "Assign a mech to use In Mech.",
  );

  await page
    .getByRole("button", { name: "Back to character", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Enter Play", exact: true }),
  ).toBeFocused();

  // Assign a manual mech with a matched catalog weapon, save, and reload fresh
  // so the combat turn reads personal stats in Play without opening Sheet/Equipment.
  await enterEdit(page);
  await configureManualMech(page);
  await save(page);
  await page.reload();

  // 2. Enter Play, read personal weapon/skill/armor, stage damage + condition
  // across mode switches, Apply, and reload.
  await enterPlay(page);
  await expect(inMechButton).toBeEnabled();
  await expect(inMechButton).toHaveAttribute("aria-pressed", "true");

  await onFootButton.click();
  await expect(onFootButton).toHaveAttribute("aria-pressed", "true");
  const onFoot = page.getByRole("region", { name: "On Foot" });
  await expect(
    onFoot.getByRole("button", { name: "View equipment" }),
  ).toHaveCount(0);

  await expect(
    onFoot.getByRole("heading", { name: "1. AUTO-PISTOL" }),
  ).toBeVisible();
  await expect(onFoot).toContainText("3B/4");
  await expect(onFoot).toContainText("5/20/45/105");
  await expect(onFoot).toContainText("10");
  await expect(onFoot).toContainText("Needs: Small Arms");
  await expect(onFoot).toContainText("Small Arms: Lvl 3 · SB/7");

  await expect(
    onFoot.getByRole("heading", { name: "HELMETS / FLAK HELMET" }),
  ).toBeVisible();
  await expect(onFoot).toContainText("Locations: Head");
  await expect(onFoot).toContainText("BAR (M/B/E/X): 1/5/1/3");

  const decreasePersonal = onFoot.getByRole("button", {
    name: "Decrease personal damage",
    exact: true,
  });
  const increasePersonal = onFoot.getByRole("button", {
    name: "Increase personal damage",
    exact: true,
  });
  const conditionInput = onFoot.getByRole("textbox", {
    name: "Condition",
    exact: true,
  });
  const addConditionButton = onFoot.getByRole("button", {
    name: "Add",
    exact: true,
  });

  await expect(decreasePersonal).toBeDisabled();
  await increasePersonal.click();
  await increasePersonal.click();
  await expect(
    onFoot.getByText("Personal damage: 2", { exact: true }),
  ).toBeVisible();

  await conditionInput.fill("Prone");
  await addConditionButton.click();
  const conditionsList = onFoot.getByRole("list", { name: "Conditions" });
  await expect(conditionsList).toContainText("Prone");
  const removeProne = conditionsList.getByRole("button", {
    name: "Remove Prone (condition 1)",
    exact: true,
  });
  await expect(removeProne).toBeVisible();

  // Switch On Foot -> In Mech -> On Foot without losing staged damage or condition.
  await inMechButton.click();
  await expect(
    page.getByText(
      "Apply or discard personal status before changing mech damage.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Fire weapon 1: (IS) Medium Laser",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Damage armor CT", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Apply personal status", exact: true }),
  ).toBeEnabled();

  await onFootButton.click();
  await expect(
    onFoot.getByText("Personal damage: 2", { exact: true }),
  ).toBeVisible();
  await expect(conditionsList).toContainText("Prone");

  if (mobile) {
    await assertNoHorizontalOverflow(page);
    await assertWithinViewportWidth(page, onFootButton, "On Foot mode button");
    await assertWithinViewportWidth(page, inMechButton, "In Mech mode button");
    await assertTouchTarget(page, increasePersonal, "Increase personal damage");
    await assertTouchTarget(page, decreasePersonal, "Decrease personal damage");
    await assertTouchTarget(page, addConditionButton, "Add condition");
    await assertTouchTarget(page, removeProne, "Remove Prone");
    await assertTouchTarget(
      page,
      page.getByRole("button", { name: "Apply personal status", exact: true }),
      "Apply personal status",
    );
    await assertTouchTarget(
      page,
      page.getByRole("button", {
        name: "Discard personal status changes",
        exact: true,
      }),
      "Discard personal status changes",
    );
  }

  await applyInPlay(page, "personal");

  await page.reload();
  await enterPlay(page);
  await onFootButton.click();
  await expect(
    onFoot.getByText("Personal damage: 2", { exact: true }),
  ).toBeVisible();
  await expect(onFoot.getByRole("list", { name: "Conditions" })).toContainText(
    "Prone",
  );

  // 3 & 4. Switch to In Mech, fire matched weapon, record CT damage, verify
  // phone layout + sticky pending bar screenshot, Apply, and verify on full Mech.
  await inMechButton.click();
  await expect(inMechButton).toHaveAttribute("aria-pressed", "true");
  const inMech = page.getByRole("region", { name: "In Mech" });
  await expect(
    inMech.getByRole("heading", { name: "Centurion CN9-A" }),
  ).toBeVisible();

  const weaponsTable = inMech.getByRole("table");
  await expect(weaponsTable).toContainText("(IS) Medium Laser");
  await expect(weaponsTable).toContainText("Right Arm");
  await expect(weaponsTable).toContainText("5 / 5 / 5");
  await expect(weaponsTable).toContainText("0 / 3 / 6 / 9");
  expect(
    await weaponsTable.evaluate(
      (el) => el.scrollWidth <= el.parentElement!.clientWidth + 1,
    ),
  ).toBe(true);

  const fireLaser = inMech.getByRole("button", {
    name: "Fire weapon 1: (IS) Medium Laser",
    exact: true,
  });
  await expect(fireLaser).toHaveAttribute("aria-pressed", "false");
  await expect(fireLaser).toHaveText("Fire");
  await expect(heatValue(inMech, page)).toHaveText("0");

  await fireLaser.click();
  await expect(fireLaser).toHaveAttribute("aria-pressed", "true");
  await expect(fireLaser).toHaveText("Fired");
  await expect(fireLaser).toBeDisabled();
  await expect(heatValue(inMech, page)).toHaveText("3");

  const damageCt = inMech.getByRole("button", {
    name: "Damage armor CT",
    exact: true,
  });
  await damageCt.click();
  await expect(armorCard(inMech, page, "Damage armor CT")).toContainText(
    "9/10",
  );
  await expect(
    page.getByRole("button", { name: "Reset all damage", exact: true }),
  ).toHaveCount(0);

  if (mobile) {
    await assertNoHorizontalOverflow(page);
    await assertWithinViewportWidth(page, onFootButton, "On Foot mode button");
    await assertWithinViewportWidth(page, inMechButton, "In Mech mode button");
    await assertWithinViewportWidth(
      page,
      page.getByRole("button", { name: "Back to character", exact: true }),
      "Back to character",
    );
    await assertTouchTarget(page, fireLaser, "Fire weapon 1");
    await assertTouchTarget(page, damageCt, "Damage armor CT");
    await assertTouchTarget(
      page,
      inMech.getByRole("button", { name: "Repair armor CT", exact: true }),
      "Repair armor CT",
    );
    await assertTouchTarget(
      page,
      inMech.getByRole("button", { name: "Increase heat", exact: true }),
      "Increase heat",
    );
    await assertTouchTarget(
      page,
      inMech.getByRole("button", { name: "Cool heat", exact: true }),
      "Cool heat",
    );
    const applyDamageButton = page.getByRole("button", {
      name: "Apply damage",
      exact: true,
    });
    const discardDamageButton = page.getByRole("button", {
      name: "Discard damage changes",
      exact: true,
    });
    await assertTouchTarget(page, applyDamageButton, "Apply damage");
    await assertTouchTarget(page, discardDamageButton, "Discard damage");

    // Scroll mode controls / Play top into view (not Apply) so sticky pending
    // bar proves it remains pinned in the lower half of the phone viewport.
    await modeGroup.scrollIntoViewIfNeeded();
    await expect
      .poll(
        async () => {
          const box = await applyDamageButton.boundingBox();
          const height = page.viewportSize()!.height;
          return (
            !!box && box.y >= height * 0.5 && box.y + box.height <= height + 1
          );
        },
        {
          message:
            "sticky pending Apply bar stays visible in the phone viewport",
        },
      )
      .toBe(true);
    await assertNoHorizontalOverflow(page);

    await page.screenshot({
      path: testInfo.outputPath("combat-play-mobile-pending.png"),
      fullPage: false,
    });
  }

  await applyInPlay(page, "mech");

  await inMech
    .getByRole("button", { name: "Open full Mech tab", exact: true })
    .click();
  const mechTabButton = page.getByRole("tab", { name: "Mech", exact: true });
  await expect(mechTabButton).toHaveAttribute("aria-selected", "true");
  await expect(mechTabButton).toBeFocused();

  const mechPanel = page.getByRole("tabpanel", { name: "Mech" });
  const fullFireLaser = mechPanel.getByRole("button", {
    name: "Fire weapon 1: (IS) Medium Laser",
    exact: true,
  });
  await expect(fullFireLaser).toHaveAttribute("aria-pressed", "true");
  await expect(fullFireLaser).toHaveText("Fired");
  await expect(fullFireLaser).toBeDisabled();
  await expect(heatValue(mechPanel, page)).toHaveText("3");
  await expect(armorCard(mechPanel, page, "Damage armor CT")).toContainText(
    "9/10",
  );
  await expect(
    mechPanel.getByRole("region", { name: "Mech damage" }).getByRole("status"),
  ).toHaveText("Damage is up to date.");

  // Reload and verify both persisted mech state and unchanged personal status.
  await page.reload();
  await openTab(page, "Mech");
  await expect(
    mechPanel.getByRole("button", {
      name: "Fire weapon 1: (IS) Medium Laser",
      exact: true,
    }),
  ).toHaveText("Fired");
  await expect(heatValue(mechPanel, page)).toHaveText("3");
  await expect(armorCard(mechPanel, page, "Damage armor CT")).toContainText(
    "9/10",
  );

  await enterPlay(page);
  await onFootButton.click();
  await expect(
    onFoot.getByText("Personal damage: 2", { exact: true }),
  ).toBeVisible();
  await expect(onFoot.getByRole("list", { name: "Conditions" })).toContainText(
    "Prone",
  );

  expect(externalRequests).toEqual([]);
});

test("owner and GM campaign sessions pin stale personal status against GM mech damage, recover via Discard, and sync personal status live to idle GM", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const gm = await createIsolatedSession(browser, testInfo, "gm");
  const owner = await createIsolatedSession(browser, testInfo, "owner");

  try {
    const campaignName = `Combat Turn Lance ${Date.now()}`;

    await gm.page.goto("/campaigns");
    await gm.page.getByLabel("Create a campaign").fill(campaignName);
    await gm.page.getByRole("button", { name: "Create" }).click();
    await expect(gm.page).toHaveURL(/\/campaigns\/[0-9a-f-]+$/, {
      timeout: 30_000,
    });
    const inviteCode = await gm.page.getByLabel("Invite code").inputValue();
    expect(inviteCode).toMatch(/^[0-9A-F]{8}$/);

    await owner.page.goto("/campaigns");
    await owner.page.getByLabel("Join a campaign").fill(inviteCode);
    await owner.page.getByRole("button", { name: "Join" }).click();
    await expect(owner.page).toHaveURL(/\/campaigns\/[0-9a-f-]+$/, {
      timeout: 30_000,
    });

    await owner.page.goto("/dashboard");
    const characterPath = await createBlankCharacter(owner.page);
    const characterUrl = owner.page.url();

    await enterEdit(owner.page);
    await configurePersonalLoadoutAndSkill(owner.page, {
      name: "Shared Lance Pilot",
      campaignName,
    });
    await configureManualMech(owner.page);
    await save(owner.page);

    // Gate both sessions on authenticated postgres_changes subscription ack.
    const ownerJoined = observeRealtimeJoin(owner.page, characterPath);
    await owner.page.reload();
    await ownerJoined();

    const gmJoined = observeRealtimeJoin(gm.page, characterPath);
    await gm.page.goto(characterUrl);
    await gmJoined();

    // Owner enters Play -> On Foot and stages personal damage + condition.
    await enterPlay(owner.page);
    const ownerModes = owner.page.getByRole("group", { name: "Play mode" });
    await ownerModes
      .getByRole("button", { name: "On Foot", exact: true })
      .click();
    const ownerOnFoot = owner.page.getByRole("region", { name: "On Foot" });
    await ownerOnFoot
      .getByRole("button", { name: "Increase personal damage", exact: true })
      .click();
    await ownerOnFoot
      .getByRole("textbox", { name: "Condition", exact: true })
      .fill("Prone");
    await ownerOnFoot.getByRole("button", { name: "Add", exact: true }).click();
    await expect(
      ownerOnFoot.getByText("Personal damage: 1", { exact: true }),
    ).toBeVisible();
    await expect(
      ownerOnFoot.getByRole("list", { name: "Conditions" }),
    ).toContainText("Prone");

    // GM enters Play -> In Mech and applies weapon firing + CT armor damage.
    await enterPlay(gm.page);
    const gmInMech = gm.page.getByRole("region", { name: "In Mech" });
    await gmInMech
      .getByRole("button", {
        name: "Fire weapon 1: (IS) Medium Laser",
        exact: true,
      })
      .click();
    await gmInMech
      .getByRole("button", { name: "Damage armor CT", exact: true })
      .click();
    await applyInPlay(gm.page, "mech");

    // Owner's pending personal values stay visible, but become stale and locked
    // so they cannot overwrite the GM's mech damage.
    const ownerPersonalBar = owner.page.getByRole("region", {
      name: "Personal status",
    });
    await expect(ownerPersonalBar.getByRole("status")).toHaveText(
      PERSONAL_STALE,
      { timeout: 30_000 },
    );
    await expect(
      ownerOnFoot.getByText("Personal damage: 1", { exact: true }),
    ).toBeVisible();
    await expect(
      ownerOnFoot.getByRole("list", { name: "Conditions" }),
    ).toContainText("Prone");
    await expect(
      ownerPersonalBar.getByRole("button", {
        name: "Apply personal status",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      ownerOnFoot.getByRole("button", {
        name: "Increase personal damage",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      ownerOnFoot.getByRole("button", {
        name: "Decrease personal damage",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      ownerOnFoot.getByRole("button", {
        name: "Remove Prone (condition 1)",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      ownerOnFoot.getByRole("textbox", { name: "Condition", exact: true }),
    ).toBeDisabled();
    await expect(
      ownerOnFoot.getByRole("button", { name: "Add", exact: true }),
    ).toBeDisabled();

    const discardStale = ownerPersonalBar.getByRole("button", {
      name: "Discard personal status changes",
      exact: true,
    });
    await expect(discardStale).toBeEnabled();
    await expect(discardStale).toHaveText("Discard, load latest");

    // Discard/load latest, verify personal status cleared and GM's mech damage arrived.
    await discardStale.click();
    await expect(discardStale).toHaveCount(0, { timeout: 30_000 });
    await expect(owner.page.getByText("Loading latest character…")).toHaveCount(
      0,
      { timeout: 30_000 },
    );

    await expect(
      ownerOnFoot.getByText("Personal damage: 0", { exact: true }),
    ).toBeVisible();
    await expect(
      ownerOnFoot.getByRole("list", { name: "Conditions" }),
    ).toHaveCount(0);

    await ownerModes
      .getByRole("button", { name: "In Mech", exact: true })
      .click();
    const ownerInMech = owner.page.getByRole("region", { name: "In Mech" });
    await expect(
      ownerInMech.getByRole("button", {
        name: "Fire weapon 1: (IS) Medium Laser",
        exact: true,
      }),
    ).toHaveText("Fired");
    await expect(heatValue(ownerInMech, owner.page)).toHaveText("3");
    await expect(
      armorCard(ownerInMech, owner.page, "Damage armor CT"),
    ).toContainText("9/10");

    // Park the GM idle in Play -> On Foot before the owner re-applies personal status.
    const gmModes = gm.page.getByRole("group", { name: "Play mode" });
    await gmModes.getByRole("button", { name: "On Foot", exact: true }).click();
    const gmOnFoot = gm.page.getByRole("region", { name: "On Foot" });
    await expect(
      gmOnFoot.getByText("Personal damage: 0", { exact: true }),
    ).toBeVisible();
    await expect(
      gmOnFoot.getByRole("list", { name: "Conditions" }),
    ).toHaveCount(0);

    // Owner re-marks personal status and applies; idle GM receives it via Realtime.
    await ownerModes
      .getByRole("button", { name: "On Foot", exact: true })
      .click();
    await ownerOnFoot
      .getByRole("button", { name: "Increase personal damage", exact: true })
      .click();
    await ownerOnFoot
      .getByRole("textbox", { name: "Condition", exact: true })
      .fill("Prone");
    await ownerOnFoot.getByRole("button", { name: "Add", exact: true }).click();
    await applyInPlay(owner.page, "personal");

    // Zero interaction on gm.page: only authenticated Realtime can deliver this.
    await expect(
      gmOnFoot.getByText("Personal damage: 1", { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      gmOnFoot.getByRole("list", { name: "Conditions" }),
    ).toContainText("Prone", { timeout: 30_000 });

    // Confirm GM's earlier mech damage remained intact after the owner's personal Apply.
    await gmModes.getByRole("button", { name: "In Mech", exact: true }).click();
    await expect(armorCard(gmInMech, gm.page, "Damage armor CT")).toContainText(
      "9/10",
    );
    await expect(heatValue(gmInMech, gm.page)).toHaveText("3");

    expect(gm.externalRequests).toEqual([]);
    expect(owner.externalRequests).toEqual([]);
  } finally {
    await gm.context.close();
    await owner.context.close();
  }
});
