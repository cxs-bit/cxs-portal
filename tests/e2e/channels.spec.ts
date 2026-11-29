import { expect, test } from "@playwright/test";

test("serves direct channel destinations and protects draft assets", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const redirect = await request.get("/portfolio", { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  expect(redirect.headers().location).toBe("/work");

  await page.goto("/work");
  await expect(page.getByRole("heading", { name: "Building for the web Showing the work" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/work$/);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Work");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("button", { name: "Menu" }).click();
  const links = navigation.getByRole("group", { name: "TV channels" });
  await expect(links.getByRole("link")).toHaveText(["Work", "Personal"]);
  await expect(links.getByRole("link", { name: "Work", exact: true })).toHaveAttribute("aria-current", "page");

  const personal = await page.goto("/personal");
  expect(personal?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Personal", exact: true })).toBeVisible();
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Personal");

  for (const [query, href] of [["Work", "/work"], ["Personal", "/personal"]]) {
    const search = await request.get("/api/search?q=" + query);
    const { results } = await search.json() as { results: { href: string }[] };
    expect(results.map(result => result.href)).toContain(href);
    expect(results.map(result => result.href)).not.toContain("/portfolio");
  }
  expect((await request.get("/preview/channel-assets/work/carlos-sosa-cv.pdf")).status()).toBe(404);
});

test("loads the playlist only after keyboard activation and preserves its dimensions", async ({ page }) => {
  let playerRequests = 0;
  await page.route("https://www.youtube-nocookie.com/**", route => {
    playerRequests += 1;
    return route.fulfill({ contentType: "text/html", body: "" });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/personal");
  const externalLink = page.getByRole("link", { name: "Open in YouTube Music" });
  test.skip(!(await externalLink.count()), "No public playlist is configured.");
  const play = page.getByRole("link", { name: "Play playlist" });
  const player = page.locator(".channel-player");
  const frame = player.locator("iframe");
  const url = new URL((await externalLink.getAttribute("href"))!);
  await expect(play).toHaveAttribute("href", url.href);
  await expect(frame).toHaveCount(0);
  expect(playerRequests).toBe(0);
  const before = await player.boundingBox();
  await play.focus();
  await play.press("Enter");
  await expect(frame).toBeFocused();
  await expect.poll(() => playerRequests).toBe(1);
  const src = new URL((await frame.getAttribute("src"))!);
  expect(src.origin).toBe("https://www.youtube-nocookie.com");
  expect(src.searchParams.get("list")).toBe(url.searchParams.get("list"));
  expect(await player.boundingBox()).toEqual(before);
  await expect(externalLink).toBeVisible();
});

test("opens direct channel choices when reduced motion disables the selector", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/work");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  if (page.viewportSize()!.width < 560) {
    await navigation.getByRole("button", { name: "Menu" }).click();
  }
  await navigation.getByRole("link", { name: "Change channel" }).click();
  await expect(page).toHaveURL("/?tune=work#channels");
  await expect(page.getByRole("dialog", { name: "TV channel selector" })).toHaveCount(0);
  const work = navigation.getByRole("group", { name: "TV channels" }).getByRole("link", { name: "Work" });
  await expect(work).toBeVisible();
  await expect(work).toHaveAttribute("href", "/work");
});

test("provides a direct playlist link without JavaScript", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, reducedMotion: "reduce" });
  try {
    await page.goto("/personal");
    const externalLink = page.getByRole("link", { name: "Open in YouTube Music" });
    test.skip(!(await externalLink.count()), "No public playlist is configured.");
    const href = (await externalLink.getAttribute("href"))!;
    await page.route(href, route => route.fulfill({ contentType: "text/html", body: "Playlist destination" }));
    await page.getByRole("link", { name: "Play playlist" }).click();
    await expect(page).toHaveURL(href);
  } finally {
    await page.close();
  }
});

test("tunes without navigating and restores the selector through browser history", async ({ page, browserName }) => {
  test.slow(); // Exercises two model loads and both directions of browser history.
  test.skip(browserName !== "chromium", "The animated scene runs on the software Chromium renderer.");
  await page.goto("/?tune=portfolio");
  const selector = page.getByRole("dialog", { name: "TV channel selector" });
  await expect(selector).toBeVisible({ timeout: 20000 });
  const next = selector.getByRole("button", { name: "Next channel" });
  await expect(page).toHaveURL("/?tune=work");
  await expect(selector.locator(".tv-channel-count")).toContainText("CH 01 / 02");
  await expect(selector.getByRole("status")).toHaveText("Work");
  const historyLength = () => page.evaluate(() => history.length);
  const before = await historyLength();
  await page.keyboard.press("ArrowLeft");
  await expect(selector.getByRole("status")).toHaveText("Personal");
  await page.keyboard.press("ArrowRight");
  await expect(selector.getByRole("status")).toHaveText("Work");
  await next.click();
  await expect(selector.locator(".tv-channel-count")).toContainText("CH 02 / 02");
  await expect(selector.getByRole("status")).toHaveText("Personal");
  expect(await historyLength()).toEqual(before);
  await expect(page).toHaveURL("/?tune=work");
  const power = selector.getByRole("switch", { name: "TV power" });
  await power.click();
  await expect(next).toBeDisabled();
  await expect(selector.getByText("TV OFF", { exact: true })).toBeVisible();
  await power.click();
  const enter = selector.getByRole("button", { name: "Enter Personal" });
  await enter.press("Enter");
  await expect(page).toHaveURL("/personal");
  await expect(page.locator("#main")).toBeFocused();
  expect(await historyLength()).toBe(before + 1);
  await page.goBack({ waitUntil: "commit" });
  await expect(selector).toBeVisible();
  await expect(enter).toBeVisible();
  await page.goForward({ waitUntil: "commit" });
  await expect(page).toHaveURL("/personal");
  await expect(selector).toHaveCount(0);
  await page.reload();
  await expect(selector).toHaveCount(0);
  if (page.viewportSize()!.width < 560) {
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Menu" }).click();
  }
  await page.getByRole("link", { name: "Change channel" }).click();
  await expect(enter).toBeVisible({ timeout: 20000 });
});
