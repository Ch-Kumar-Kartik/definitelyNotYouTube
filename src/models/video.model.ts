import { prisma } from "../db/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Id } from "../utils/id.js";
import { ownerBriefSelect } from "./user.model.js";

export const videoCardSelect = {
  id: true,
  title: true,
  description: true,
  thumbnail: true,
  videoFile: true,
  duration: true,
  views: true,
  createdAt: true,
  owner: { select: ownerBriefSelect },
} as const satisfies Prisma.VideoSelect;

export const videoListSelect = {
  ...videoCardSelect,
  isPublished: true,
} as const satisfies Prisma.VideoSelect;

export const videoExists = async (id: Id): Promise<boolean> =>
  (await prisma.video.count({ where: { id } })) > 0;
