import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

const TEST_VOICE_PACK_ID = "00000000-0000-4000-8000-000000000001";

function testWav(): Buffer {
  const samples = 12_000;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24_000, 24);
  buffer.writeUInt32LE(48_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

async function prepareAccount(page: Page, nickname: string): Promise<void> {
  const playerId = randomUUID();
  const accountToken = randomBytes(32).toString("hex");
  const response = await page.request.put("http://127.0.0.1:3001/api/account/address", {
    headers: {
      "content-type": "audio/wav",
      "x-player-id": playerId,
      "x-account-token": accountToken,
    },
    data: testWav(),
  });
  expect(response.ok()).toBe(true);
  const { addressId } = await response.json() as { addressId: string };
  await page.addInitScript((account) => {
    localStorage.setItem("mafia:account:v1", JSON.stringify(account));
  }, { version: 1, playerId, accountToken, nickname, addressId });
}

async function createRoom(page: Page, nickname = "Host"): Promise<string> {
  await prepareAccount(page, nickname);
  await page.goto("/");
  await page.locator(".entry-panel__host button").click();
  await expect(page).toHaveURL(/\/host\/[A-HJ-NP-Z2-9]{6}$/);
  return page.url().split("/").at(-1)!;
}

async function selectVoicePack(page: Page): Promise<void> {
  await page.locator(".game-settings select").selectOption(TEST_VOICE_PACK_ID);
  await expect(page.locator(".game-settings select")).toHaveValue(TEST_VOICE_PACK_ID);
}

async function joinPlayer(
  context: BrowserContext,
  roomCode: string,
  nickname: string,
): Promise<Page> {
  const page = await context.newPage();
  await prepareAccount(page, nickname);
  await page.goto(`/room/${roomCode}`);
  await page.locator(".join-form button").click();
  await expect(page.locator(".player-layout")).toBeVisible();
  return page;
}

test("host creates a room and three phones join it", async ({ browser, page }) => {
  const roomCode = await createRoom(page);
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  try {
    for (let index = 0; index < contexts.length; index += 1) {
      await joinPlayer(contexts[index]!, roomCode, `Player ${index + 2}`);
    }
    await expect(page.locator(".players-panel .player-row")).toHaveCount(4);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("global navigation, profile name and latest lobby are available outside rooms", async ({ page }) => {
  await prepareAccount(page, "Лена");
  await page.addInitScript(() => {
    localStorage.setItem("mafia:admin-token", "e2e-admin-secret");
    localStorage.setItem("mafia:session:player:ABC234", JSON.stringify({
      roomCode: "ABC234",
      token: "x".repeat(24),
      kind: "player",
      updatedAt: 10,
    }));
    localStorage.setItem("mafia:session:host:XYZ567", JSON.stringify({
      roomCode: "XYZ567",
      token: "y".repeat(24),
      kind: "host",
      updatedAt: 20,
    }));
  });
  await page.goto("/");
  await expect(page.locator(".profile-name")).toContainText("Лена");
  await expect(page.locator(".entry-panel input")).toHaveCount(1);
  await expect(page.locator(".current-room")).toContainText("XYZ567");
  await page.locator(".nav-burger").click();
  await expect(page.locator(".nav-drawer")).toHaveClass(/is-open/);
  await expect(page.getByRole("link", { name: "Войс-паки" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".nav-drawer")).not.toHaveClass(/is-open/);
});

test("profile plays the saved address and voice pack modal lists every cue", async ({ page }) => {
  await prepareAccount(page, "Лена");
  await page.addInitScript(() => {
    localStorage.setItem("mafia:admin-token", "e2e-admin-secret");
  });
  await page.goto("/profile");
  await expect(page.locator(".voice-recorder audio")).toHaveCount(1);
  await page.goto("/voice-packs");
  await page.getByRole("button", { name: "Прослушать" }).first().click();
  await expect(page.locator(".audio-modal audio")).toHaveCount(14);
  await page.keyboard.press("Escape");
  await expect(page.locator(".audio-modal")).toHaveCount(0);
});

test("host is included in a six-player role deal", async ({ browser, page }) => {
  const roomCode = await createRoom(page);
  const contexts = await Promise.all(Array.from({ length: 5 }, () => browser.newContext()));
  try {
    for (let index = 0; index < contexts.length; index += 1) {
      await joinPlayer(contexts[index]!, roomCode, `Player ${index + 2}`);
    }
    await expect(page.locator(".players-panel .player-row")).toHaveCount(6);
    await selectVoicePack(page);
    await page.getByRole("button", { name: "Разрешить звук и не гасить экран" }).click();
    await page.getByRole("button", { name: /Раздать роли/ }).click();
    await expect(page.locator(".role-reveal-stage")).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("admin controls a complete virtual table from one browser", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("mafia:admin-token", "e2e-admin-secret");
  });
  await createRoom(page, "Administrator");
  await page.getByRole("button", { name: "Провести тестовую игру" }).click();
  await expect(page.locator(".players-panel .player-row")).toHaveCount(6);
  await selectVoicePack(page);
  await page.getByRole("button", { name: "Разрешить звук и не гасить экран" }).click();
  await page.getByRole("button", { name: /Раздать роли/ }).click();
  await expect(page.locator(".test-console")).toBeVisible();
  await expect(page.locator(".test-players button")).toHaveCount(6);

  for (let index = 0; index < 6; index += 1) {
    await page.locator(".test-players button").nth(index).click();
    await page.locator(".role-card").click();
    await page.locator(".role-reveal-stage > .button").click();
  }
  await expect(page.locator(".host-actions .button").filter({ hasText: "6/6" })).toBeVisible();
});
