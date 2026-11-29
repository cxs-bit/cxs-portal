import { expect, test } from "@playwright/test";

const dashboardId = "/images/projects/rally-scoring/dashboard.webp";
const rosterId = "/images/projects/rally-scoring/teams.webp";
const layoutKey = "cxs-wall-layout:v2:work";
const legacyLayoutKey = "cxs-wall-layout:v1:portfolio";

test("reorders the TV room posters, remembers their slots, and resets the wall", async ({ page, browserName, isMobile }) => {
  test.setTimeout(90_000);
  test.skip(browserName !== "chromium", "Uses Chromium's software WebGL renderer and native touch input.");

  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.route("**/api/tv/artwork", route => route.fulfill({ json: { covers: [], posters: [] } }));

  const selector = page.getByRole("dialog", { name: "TV channel selector" });
  const viewer = page.getByRole("dialog", { name: "Poster viewer" });
  const explore = selector.getByRole("button", { name: "Explore wall" });
  const wall = selector.getByRole("region", { name: "Work poster wall" });
  const canvas = selector.locator(".crt-intro-stage canvas");
  const readOrder = () => page.evaluate(key => {
    const value = localStorage.getItem(key);
    return value === null ? null : (JSON.parse(value) as { order: string[] }).order;
  }, layoutKey);

  // Use exposed points on the first two prints in each TV room framing.
  const start = isMobile ? { x: 120, y: 235 } : { x: 516, y: 172 };
  const end = isMobile ? { x: 270, y: 235 } : { x: 850, y: 150 };
  const openPoster = async ({ x, y }: typeof start, title: string) => {
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(viewer.getByRole("button", { name: `View screenshot · ${title}`, exact: true })).toBeVisible();
    await viewer.getByRole("button", { name: "Close poster viewer" }).click();
    await expect(viewer).toBeHidden();
  };

  await page.goto("/?tune=work");
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await openPoster(start, "Scoring dashboard");
  expect(await readOrder()).toBeNull();

  if (isMobile) {
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    for (let step = 1; step <= 6; step += 1) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{
          x: Math.round(start.x + (end.x - start.x) * step / 6),
          y: Math.round(start.y + (end.y - start.y) * step / 6),
        }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
  }

  await expect.poll(async () => (await readOrder())?.slice(0, 2)).toEqual([rosterId, dashboardId]);
  await expect(viewer).toBeHidden();
  await expect(wall).toBeHidden();
  await openPoster(start, "Team roster");
  await openPoster(end, "Scoring dashboard");
  const movedOrder = await readOrder();

  await page.reload();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await openPoster(end, "Scoring dashboard");
  expect(await readOrder()).toEqual(movedOrder);

  await page.evaluate(([currentKey, legacyKey]) => {
    const saved = localStorage.getItem(currentKey);
    if (saved === null) throw new Error("Expected a saved Work wall arrangement");
    localStorage.setItem(legacyKey, saved);
    localStorage.removeItem(currentKey);
  }, [layoutKey, legacyLayoutKey]);
  await page.reload();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await openPoster(end, "Scoring dashboard");

  await explore.click();
  await wall.getByRole("button", { name: "Reset layout", exact: true }).click();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), legacyLayoutKey)).toBeNull();
  await expect.poll(readOrder).toBeNull();
  await wall.getByRole("button", { name: "Back to TV" }).click();
  await expect(selector.locator(".crt-picture")).toHaveCSS("transform", "none");
  await openPoster(start, "Scoring dashboard");
});

test("reorders the gallery and viewer and keeps new playlist entries available", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium", "Uses the TV room's software WebGL renderer.");
  test.setTimeout(60_000);
  let titles = ["Dawn", "Noon", "Dusk"];
  await page.route("**/api/tv/artwork", route => route.fulfill({ json: {
    posters: titles.map(title => ({ id: title, title, kind: "track", description: "" })),
  } }));
  await page.goto("/?tune=personal");
  await page.getByRole("button", { name: "Explore wall" }).click({ timeout: 20_000 });
  const wall = page.getByRole("region", { name: "Personal poster wall" });
  const order = wall.locator(".wall-print-title");
  const dawn = wall.getByRole("button", { name: "Dawn", exact: true });
  const dusk = wall.getByRole("button", { name: "Dusk", exact: true });
  if (isMobile) {
    await wall.getByRole("button", { name: "Move Dawn", exact: true }).tap();
    await dusk.tap();
  } else {
    await expect(dawn).toBeVisible();
    const cards = wall.locator(".wall-card");
    const start = await cards.nth(0).boundingBox();
    const end = await cards.nth(2).boundingBox();
    if (!start || !end) throw new Error("Expected both poster slots to be visible");
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 6 });
    await expect(wall.locator(".wall-print-lifted")).toBeVisible();
    await expect.poll(async () => {
      const neighbor = await cards.nth(1).boundingBox();
      return neighbor ? Math.hypot(neighbor.x - start.x, neighbor.y - start.y) : Infinity;
    }).toBeLessThan(2);
    await page.mouse.up();
  }
  await expect(order).toHaveText(["Noon", "Dusk", "Dawn"]);
  const viewer = page.getByRole("dialog", { name: "Poster viewer" });
  await expect(viewer).toBeHidden();
  await dusk.click();
  await viewer.getByRole("button", { name: "Next poster" }).click();
  await expect(viewer.getByRole("heading", { name: "Dawn" })).toBeVisible();
  await viewer.getByRole("button", { name: "Close poster viewer" }).click();
  await expect(viewer).toBeHidden();

  titles = ["Midnight", "Dawn", "Dusk"];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(order).toHaveText(["Dusk", "Dawn", "Midnight"]);
  const move = wall.getByRole("button", { name: "Move Dawn", exact: true });
  await move.focus();
  await expect(move).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(move).toHaveAttribute("aria-pressed", "true");
  await dusk.focus();
  await page.keyboard.press("Enter");
  await expect(order).toHaveText(["Dawn", "Dusk", "Midnight"]);
  await wall.getByRole("button", { name: "Reset layout" }).click();
  await expect(order).toHaveText(titles);
});
