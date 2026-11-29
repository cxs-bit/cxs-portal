import { afterEach, describe, expect, it, vi } from "vitest";
import { getPlaylistArtwork } from "../src/lib/playlist-artwork";

vi.mock("server-only", () => ({}));

const playlist = "https://music.youtube.com/playlist?list=PLExample";
const apiKey = "test-key";
const high = "https://i.ytimg.com/vi/example/hqdefault.jpg";
const medium = "https://i.ytimg.com/vi/other/mqdefault.jpg";

afterEach(() => vi.unstubAllGlobals());

describe("playlist artwork", () => {
  it("reads a single page and selects distinct thumbnails from verified hosts in playlist order", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      items: [
        { snippet: {
          title: " First Track ",
          videoOwnerChannelTitle: "First Artist",
          channelTitle: "Playlist Owner",
          resourceId: { videoId: "AbC_123-xyz" },
          thumbnails: { high: { url: high }, default: { url: medium } },
        } },
        { snippet: { thumbnails: { high: { url: high } } } },
        { snippet: { thumbnails: { high: { url: "https://i.ytimg.com.example.org/art.jpg" }, medium: { url: medium } } } },
        { snippet: { thumbnails: { high: { url: "http://i.ytimg.com/art.jpg" } } } },
        { snippet: { thumbnails: { high: { url: "https://i.ytimg.com:3000/art.jpg" } } } },
        {},
      ],
      nextPageToken: "unused",
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getPlaylistArtwork(playlist, apiKey)).resolves.toEqual({
      covers: [high, medium],
      posters: [
        { id: `track:${high}`, title: "First Track", description: "First Artist", listenUrl: "https://music.youtube.com/watch?v=AbC_123-xyz", image: high, kind: "track" },
        { id: `track:${medium}`, title: "YouTube track", description: "", image: medium, kind: "track" },
      ],
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      new URL("https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=PLExample&maxResults=50&fields=items%28snippet%28thumbnails%2Ctitle%2CvideoOwnerChannelTitle%2CresourceId%2FvideoId%29%29"),
      {
        headers: { "X-Goog-Api-Key": apiKey },
        redirect: "error",
        signal: expect.any(AbortSignal),
        cache: "no-store",
      },
    );
  });

  it("caps the number of returned thumbnails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      items: Array.from({ length: 50 }, (_, index) => ({
        snippet: { thumbnails: { high: { url: `https://i.ytimg.com/vi/${index}/hqdefault.jpg` } } },
      })),
    })));

    const artwork = await getPlaylistArtwork(playlist, apiKey);
    expect(artwork?.covers).toHaveLength(16);
    expect(artwork?.posters.map((poster) => poster.image)).toEqual(artwork?.covers);
  });

  it("uses the largest verified image while keeping IDs from earlier wall layouts", async () => {
    const maxres = "https://i.ytimg.com/vi/example/maxresdefault.jpg";
    const larger = "https://i.ytimg.com/vi/other/custom.jpg";
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      items: [
        { snippet: { thumbnails: { medium: { url: medium }, maxres: { url: maxres } } } },
        { snippet: { thumbnails: { medium: { url: medium }, maxres: { url: larger } } } },
        { snippet: { thumbnails: {
          high: { url: high },
          alternate: { url: larger, width: 1920, height: 1080 },
          uhd: { url: "https://example.org/cover.jpg" },
          qhd: { url: "https://i.ytimg.com/vi/other/small.jpg", width: 120, height: 90 },
        } } },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);

    const artwork = await getPlaylistArtwork(playlist, apiKey);
    expect(artwork?.covers).toEqual([maxres, larger]);
    expect(artwork?.posters.map(({ id, image }) => ({ id, image }))).toEqual([
      { id: `track:${medium}`, image: maxres },
      { id: `track:${high}`, image: larger },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts additional thumbnail sizes and skips malformed items or sizes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      items: [
        null,
        { snippet: { thumbnails: "unavailable" } },
        { snippet: { thumbnails: { high: { url: 42 }, fhd: { url: high } } } },
        { snippet: { thumbnails: { qhd: { url: medium } } } },
      ],
    })));

    await expect(getPlaylistArtwork(playlist, apiKey)).resolves.toMatchObject({ covers: [high, medium] });
  });

  it("uses the canonical playlist URL to retrieve one public thumbnail without an API key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      thumbnail_url: high,
      title: "My Playlist",
      author_name: "Playlist Owner",
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getPlaylistArtwork(playlist, undefined)).resolves.toEqual({
      covers: [high],
      posters: [{
        id: "playlist:PLExample",
        title: "My Playlist",
        description: "Playlist Owner",
        image: high,
        kind: "playlist",
        listenUrl: playlist,
      }],
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      new URL("https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fplaylist%3Flist%3DPLExample&format=json"),
      {
        headers: undefined,
        redirect: "error",
        signal: expect.any(AbortSignal),
        cache: "no-store",
      },
    );
  });

  it("skips the network for a missing or invalid playlist", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(getPlaylistArtwork(undefined, undefined)).resolves.toBeNull();
    await expect(getPlaylistArtwork(undefined, apiKey)).resolves.toBeNull();
    await expect(getPlaylistArtwork("https://example.com/playlist?list=PLExample", apiKey)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles rejected requests, YouTube errors and malformed responses", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ items: false })));

    await expect(getPlaylistArtwork(playlist, apiKey)).resolves.toBeNull();
    await expect(getPlaylistArtwork(playlist, apiKey)).resolves.toBeNull();
    await expect(getPlaylistArtwork(playlist, apiKey)).resolves.toBeNull();
  });

  it("handles a failed oEmbed request or an unverified thumbnail URL", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ thumbnail_url: "https://example.com/art.jpg" })));

    await expect(getPlaylistArtwork(playlist, undefined)).resolves.toBeNull();
    await expect(getPlaylistArtwork(playlist, undefined)).resolves.toBeNull();
  });
});
