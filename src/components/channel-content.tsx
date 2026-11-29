import Image from "next/image";
import { youtubePlaylistId, type Personal } from "@/lib/channel-data";
import { ChannelPlaylist } from "./channel-playlist";

export function PersonalContent({ personal }: { personal: Personal }) {
  const playlistId = personal.playlist && youtubePlaylistId(personal.playlist);
  return (
    <article className="site-wrap channel-page personal-channel">
      <header className="channel-heading">
        <h1>Personal</h1>
      </header>
      <div className="personal-channel-content">
        {personal.portrait && (
          <figure className="portrait-card">
            <Image unoptimized src={personal.portrait.href} width={600} height={750} alt={personal.portrait.alt} />
            <figcaption>{personal.portrait.caption}</figcaption>
          </figure>
        )}
        <section className="channel-section personal-playlist">
          <h2>Favorite songs</h2>
          {playlistId && personal.playlist
            ? <ChannelPlaylist playlistId={playlistId} href={personal.playlist} />
            : <p className="channel-placeholder">YouTube Music playlist coming soon.</p>}
        </section>
        <section className="channel-section personal-fact">
          <h2>Portfolio fun fact</h2>
          {personal.fact
            ? <p className="channel-copy">{personal.fact}</p>
            : <p className="channel-copy channel-placeholder">Fun fact coming soon.</p>}
        </section>
      </div>
    </article>
  );
}
