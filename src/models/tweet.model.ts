import { prisma } from "../db/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Id } from "../utils/id.js";
import { ownerWithNameSelect } from "./user.model.js";

export const tweetOwnerInclude = {
  owner: { select: ownerWithNameSelect },
} as const satisfies Prisma.TweetInclude;

export const tweetExists = async (id: Id): Promise<boolean> =>
  (await prisma.tweet.count({ where: { id } })) > 0;
