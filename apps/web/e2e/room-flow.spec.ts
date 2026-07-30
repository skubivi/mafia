import { expect, test, type BrowserContext, type Page } from "@playwright/test";

async function joinPlayer(
  context: BrowserContext,
  roomCode: string,
  name: string,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/room/${roomCode}`);
  await page.getByLabel("Игровое имя").fill(name);
  await page.getByRole("button", { name: "Сесть за стол" }).click();
  await expect(page.getByText("Собираем город")).toBeVisible();
  return page;
}

test("host creates a room and three phones join it", async ({ browser, page }) => {
  await page.goto("/");
  await page.getByLabel("Ваше игровое имя").fill("Хост");
  await page.getByRole("button", { name: /Создать комнату/ }).click();
  await expect(page).toHaveURL(/\/host\/[A-HJ-NP-Z2-9]{6}$/);
  const roomCode = page.url().split("/").at(-1);
  if (!roomCode) throw new Error("Room code is missing");

  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext(),
    browser.newContext(),
  ]);
  try {
    await joinPlayer(contexts[0]!, roomCode, "Анна");
    await joinPlayer(contexts[1]!, roomCode, "Борис");
    await joinPlayer(contexts[2]!, roomCode, "Вера");
    await expect(page.getByText("4 живых")).toBeVisible();
    for (const name of ["Хост", "Анна", "Борис", "Вера"]) {
      await expect(
        page
          .locator(".players-panel .player-row")
          .filter({ hasText: name }),
      ).toBeVisible();
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("host is included in a six-player role deal", async ({ browser, page }) => {
  await page.goto("/");
  await page.getByLabel("Ваше игровое имя").fill("Хост");
  await page.getByRole("button", { name: /Создать комнату/ }).click();
  await expect(page).toHaveURL(/\/host\/[A-HJ-NP-Z2-9]{6}$/);
  const roomCode = page.url().split("/").at(-1);
  if (!roomCode) throw new Error("Room code is missing");

  const contexts = await Promise.all(
    Array.from({ length: 5 }, () => browser.newContext()),
  );
  try {
    const names = ["Анна", "Борис", "Вера", "Глеб", "Даша"];
    for (let index = 0; index < contexts.length; index += 1) {
      await joinPlayer(contexts[index]!, roomCode, names[index]!);
    }
    await expect(page.getByText("6 живых")).toBeVisible();
    await page
      .getByRole("button", { name: "Разрешить звук и не гасить экран" })
      .click();
    await page.getByRole("button", { name: "Раздать роли · 6" }).click();
    await expect(page.getByRole("heading", { name: "Раздача ролей" })).toBeVisible();
    await page.locator(".role-card").click();
    await expect(page.getByRole("button", { name: "Я запомнил роль" })).toBeEnabled();
    await page.getByRole("button", { name: "Я запомнил роль" }).click();
    await expect(
      page.getByRole("button", { name: /Начать первый день · готовы 1\/6/ }),
    ).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
