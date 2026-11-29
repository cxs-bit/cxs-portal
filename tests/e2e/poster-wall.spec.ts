import { expect, test } from "@playwright/test";

const tracks = [
  {
    id: "test-track-one",
    title: "Night Signal",
    description: "Test Artist One",
    listenUrl: "https://music.youtube.com/watch?v=AbC_123-xyz",
    image: "/images/projects/rally-scoring/dashboard.webp",
    kind: "track",
  },
  {
    id: "test-track-two",
    title: "Morning Signal",
    description: "Test Artist Two",
    listenUrl: "https://music.youtube.com/watch?v=xYz-456_789",
    image: "/images/projects/rally-scoring/teams.webp",
    kind: "track",
  },
];

test("previews and opens TV wall posters, browses neighbors, and restores focus", async ({ page, browserName, isMobile }) => {
  test.setTimeout(60_000);
  test.skip(browserName !== "chromium", "Uses Chromium's software WebGL renderer.");
  await page.route("**/api/tv/artwork", route => route.fulfill({
    json: { covers: tracks.map(track => track.image), posters: tracks },
  }));

  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/?tune=work");
  const selector = page.getByRole("dialog", { name: "TV channel selector" });
  await expect(selector).toBeVisible({ timeout: 20000 });
  const explore = selector.getByRole("button", { name: "Explore wall" });
  const preview = selector.locator(".tv-poster-info");
  const viewer = page.getByRole("dialog", { name: "Poster viewer" });
  const closeViewer = viewer.getByRole("button", { name: "Close poster viewer" });
  const nextPoster = viewer.getByRole("button", { name: "Next poster" });
  const previousPoster = viewer.getByRole("button", { name: "Previous poster" });
  const status = selector.getByRole("status");
  const next = selector.getByRole("button", { name: "Next channel" });

  const glass = selector.locator(".crt-power-area");
  const hint = selector.locator(".tv-entry-hint");
  await expect(hint.getByText(isMobile ? "Tap to enter" : "Click to enter")).toBeVisible();
  const initialWidth = (await glass.boundingBox())!.width;
  // Aim at the exposed dashboard print above the cabinet in each framing.
  if (isMobile) {
    await page.touchscreen.tap(120, 235);
  } else {
    await page.mouse.move(516, 172);
    await expect(page.locator(".pointer-spotlight")).toBeHidden();
    await expect(preview.getByText("Scoring dashboard", { exact: true })).toBeVisible();
    await expect(preview.locator(".tv-preview-art")).toHaveCSS("background-image", /dashboard\.webp/);
    await expect(hint).toHaveCSS("opacity", "0");
    await expect(viewer).toBeHidden();
    await expect.poll(async () => (await glass.boundingBox())!.width).toBeGreaterThan(initialWidth * 1.05);
    await page.mouse.click(516, 172);
  }
  await expect(viewer.getByRole("heading", { name: "Rally Scoring demo", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(explore).toBeFocused();

  await explore.click();
  const work = selector.getByRole("region", { name: "Work poster wall" });
  const back = work.getByRole("button", { name: "Back to TV" });
  const dashboard = work.getByRole("button", { name: "Scoring dashboard", exact: true });
  await expect(back).toBeFocused();
  await expect(work.getByRole("button", { name: "Team roster", exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(selector.locator(".crt-picture")).toHaveCSS("opacity", "0");

  if (!isMobile) {
    const sibling = work.getByRole("button", { name: "Team roster", exact: true }).locator(".wall-print");
    await dashboard.hover();
    await expect(sibling).toHaveCSS("filter", "brightness(0.84)");
    await expect(preview.getByText("Scoring dashboard", { exact: true })).toBeVisible();
    await expect(viewer).toBeHidden();
    await back.hover();
    await expect(sibling).toHaveCSS("filter", "none");
    await expect(preview).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(dashboard).toBeFocused();
    await expect(sibling).toHaveCSS("filter", "brightness(0.84)");
    await expect(preview.getByText("Scoring dashboard", { exact: true })).toBeVisible();
  }
  if (isMobile) await dashboard.tap();
  else await page.keyboard.press("Enter");
  await expect(viewer.getByRole("heading", { name: "Rally Scoring demo", exact: true })).toBeVisible();
  await expect(viewer.locator("video")).toHaveAttribute("src", "/videos/projects/rally-scoring/rally-scoring-demo.mp4");
  await expect.poll(() => viewer.locator("video").evaluate(video => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  await viewer.getByRole("button", { name: "View screenshot" }).click();
  await expect(viewer.getByText(/Rally dashboard showing team and station totals/)).toBeVisible();
  if (!isMobile) {
    const rail = (await nextPoster.boundingBox())!;
    const face = nextPoster.locator(".tv-arrow-face");
    await page.mouse.move(rail.x + rail.width / 2, rail.y + 8);
    const glyph = face.locator("svg");
    await expect(glyph).toHaveCSS("translate", "0px");
    await expect(nextPoster).not.toHaveAttribute("data-spotlight", "");
    await face.hover();
    await expect(glyph).toHaveCSS("translate", "4px");
    await page.mouse.move(rail.x + rail.width / 2, rail.y + 8);
    await expect(glyph).toHaveCSS("translate", "0px");
    await expect(face).toHaveCSS("transform", "none");
  }
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading", { name: "Team roster", exact: true })).toBeVisible();
  const expandedImage = viewer.getByRole("img", { name: "Team roster" });
  await expect(expandedImage).toHaveAttribute("src", "/images/projects/rally-scoring/teams.webp");
  await expect(expandedImage).toHaveCSS("object-fit", "contain");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByRole("heading", { name: "Scoring dashboard", exact: true })).toBeVisible();
  await closeViewer.click();
  await expect(viewer).toBeHidden();
  await expect(dashboard).toBeFocused();
  if (isMobile) await back.tap();
  else await page.keyboard.press("Escape");
  await expect(work).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await expect(explore).toBeFocused();
  await expect(status).toHaveText("Work");

  await next.click();
  await expect(status).toHaveText("Personal");
  await explore.click();
  const personal = selector.getByRole("region", { name: "Personal poster wall" });
  await expect(preview).toHaveCount(0);
  await expect(personal.getByRole("button", { name: tracks[1].title, exact: true })).toBeVisible();
  const track = personal.getByRole("button", { name: tracks[0].title, exact: true });
  if (isMobile) {
    await track.tap();
  } else {
    await track.hover();
    await expect(preview.locator(".tv-preview-art")).toHaveCSS("background-size", "contain");
    await expect(preview.getByText(tracks[0].description)).toBeVisible();
    await track.click();
  }
  await expect(viewer.getByRole("heading", { name: tracks[0].title, exact: true })).toBeVisible();
  const listen = viewer.getByRole("link", { name: /Listen on YouTube Music/ });
  await expect(listen).toHaveAttribute("href", tracks[0].listenUrl);
  await expect(viewer.getByText(tracks[0].description, { exact: true })).toBeVisible();
  await nextPoster.click();
  await expect(listen).toHaveAttribute("href", tracks[1].listenUrl);
  await page.context().route(tracks[1].listenUrl, route => route.fulfill({ contentType: "text/plain", body: "Track" }));
  const [musicPage] = await Promise.all([page.waitForEvent("popup"), listen.click()]);
  await expect(musicPage).toHaveURL(tracks[1].listenUrl);
  await musicPage.close();
  await expect(viewer.getByRole("heading", { name: tracks[1].title, exact: true })).toBeVisible();
  await previousPoster.click();
  await expect(viewer.getByRole("heading", { name: tracks[0].title, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(track).toBeFocused();
  await personal.getByRole("button", { name: "Back to TV" }).click();
  await next.click();
  await expect(status).toHaveText("Work");
  await expect(preview).toHaveCount(0);
  await explore.click();
  await expect(dashboard).toBeVisible();
  await expect(work.getByRole("button", { name: tracks[0].title, exact: true })).toHaveCount(0);
});
