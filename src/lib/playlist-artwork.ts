import "server-only";

import { z } from "zod";
import { youtubePlaylistId } from "./channel-data";
import type { WallPoster } from "./wall-posters";

const maxCovers = 16;
const thumbnailHosts = new Set(["i.ytimg.com", "i9.ytimg.com", "img.youtube.com"]);
const legacyThumbnailSizes = ["medium", "high", "standard", "maxres", "default"] as const;
const thumbnailAreas = new Map([
  ["default", 120 * 90],
  ["medium", 320 * 180],
  ["high", 480 * 360],
  ["standard", 640 * 480],
  ["maxres", 1280 * 720],
  ["fhd", 1920 * 1080],
  ["qhd", 2560 * 1440],
  ["uhd", 3840 * 2160],
]);
const thumbnailDimension = z.number().int().positive().optional().catch(undefined);
const thumbnail = z.object({ url: z.string(), width: thumbnailDimension, height: thumbnailDimension });
const metadataText = z.string().trim().catch("");
const playlistItem = z.object({
  snippet: z.object({
    thumbnails: z.record(z.string(), z.unknown()),
    title: metadataText,
    videoOwnerChannelTitle: metadataText,
    resourceId: z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).nullish().catch(null),
  }),
});
const playlistItems = z.object({
  items: z.array(z.unknown()),
});
const playlistEmbed = z.object({
  thumbnail_url: z.string(),
  title: metadataText,
  author_name: metadataText,
});

type PlaylistArtwork = {
  covers: string[];
  posters: WallPoster[];
};

function verifiedThumbnail(value: string) {
  const url = URL.parse(value);
  if (url?.protocol === "https:" && thumbnailHosts.has(url.hostname)
    && !url.port && !url.username && !url.password) return url.href;
  return null;
}

export async function getPlaylistArtwork(
  playlist: string | undefined,
  apiKey: string | undefined,
): Promise<PlaylistArtwork | null> {
  const playlistId = playlist && youtubePlaylistId(playlist);
  if (!playlistId) return null;

  const url = apiKey
    ? new URL("https://www.googleapis.com/youtube/v3/playlistItems")
    : new URL("https://www.youtube.com/oembed");
  url.search = new URLSearchParams(apiKey
    ? { part: "snippet", playlistId, maxResults: "50", fields: "items(snippet(thumbnails,title,videoOwnerChannelTitle,resourceId/videoId))" }
    : { url: `https://www.youtube.com/playlist?list=${playlistId}`, format: "json" }).toString();

  try {
    const response = await fetch(url, {
      headers: apiKey ? { "X-Goog-Api-Key": apiKey } : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(3500),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!apiKey) {
      const parsed = playlistEmbed.safeParse(body);
      if (!parsed.success) return null;
      const cover = verifiedThumbnail(parsed.data.thumbnail_url);
      if (!cover) return null;
      return {
        covers: [cover],
        posters: [{
          id: `playlist:${playlistId}`,
          title: parsed.data.title || "YouTube playlist",
          description: parsed.data.author_name,
          image: cover,
          kind: "playlist",
          listenUrl: `https://music.youtube.com/playlist?list=${playlistId}`,
        }],
      };
    }
    const parsed = playlistItems.safeParse(body);
    if (!parsed.success) return null;

    const postersByCover = new Map<string, WallPoster>();
    const posterIds = new Set<string>();
    for (const item of parsed.data.items) {
      const parsedItem = playlistItem.safeParse(item);
      if (!parsedItem.success) continue;
      const { thumbnails, title, videoOwnerChannelTitle, resourceId } = parsedItem.data.snippet;
      const sizes = new Set([...legacyThumbnailSizes, ...Object.keys(thumbnails)]);
      let id: string | undefined;
      let bestCover: { url: string; area: number } | undefined;
      for (const size of sizes) {
        const candidate = thumbnail.safeParse(thumbnails[size]);
        if (!candidate.success) continue;
        const cover = verifiedThumbnail(candidate.data.url);
        if (!cover) continue;
        // Keep saved wall layouts keyed by the URL selected before the resolution upgrade.
        id ??= `track:${cover}`;
        const { width, height } = candidate.data;
        const area = width && height ? width * height : thumbnailAreas.get(size) ?? 0;
        if (!bestCover || area > bestCover.area) bestCover = { url: cover, area };
      }
      if (!id || !bestCover || posterIds.has(id) || postersByCover.has(bestCover.url)) continue;
      posterIds.add(id);
      postersByCover.set(bestCover.url, {
        id,
        title: title || "YouTube track",
        description: videoOwnerChannelTitle,
        image: bestCover.url,
        listenUrl: resourceId ? `https://music.youtube.com/watch?v=${resourceId.videoId}` : undefined,
        kind: "track",
      });
      if (postersByCover.size === maxCovers) break;
    }
    return { covers: [...postersByCover.keys()], posters: [...postersByCover.values()] };
  } catch {
    return null;
  }
}
