import "server-only";

import { projects } from "./site";
import type { WallPosterCatalog } from "./wall-posters";

export function getWallPosterCatalog(): WallPosterCatalog {
  const work: WallPosterCatalog["work"] = projects.flatMap((project) => {
    const screenshots = project.gallery?.length
      ? project.gallery
      : project.screenshot ? [{ ...project.screenshot, caption: project.title }] : [];

    return [
      ...screenshots.map((screenshot) => ({
        id: screenshot.src,
        title: screenshot.caption,
        source: project.title,
        description: screenshot.alt,
        image: screenshot.src,
        demo: project.demo,
        kind: "project" as const,
      })),
      ...(project.technologies ?? []).map((technology) => ({
        id: `${project.href}-${technology.title}`,
        title: technology.title,
        description: `Used in ${project.title}.`,
        image: technology.logo,
        kind: "technology" as const,
      })),
    ];
  });

  return { work };
}
