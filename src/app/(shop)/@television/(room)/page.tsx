import { CrtIntro } from "@/components/crt-intro";
import { PersonalContent } from "@/components/channel-content";
import { PortfolioContent } from "@/components/portfolio-content";
import { getVisibleChannels } from "@/lib/channels";
import { getWallPosterCatalog } from "@/lib/wall-poster-catalog";

export default async function TelevisionPage() {
  const { personal } = await getVisibleChannels();
  return <CrtIntro panels={{
    work: <PortfolioContent />,
    personal: personal && <PersonalContent personal={personal} />,
  }} wallPosters={getWallPosterCatalog()} />;
}
