import type { Prisma } from "../generated/prisma/client.js";
import type { Id } from "../utils/id.js";
import { commentExists } from "./comment.model.js";
import { tweetExists } from "./tweet.model.js";
import { videoExists } from "./video.model.js";

export type LikeTarget = "video" | "comment" | "tweet";

interface LikeTargetConfig {
  exists(id: Id): Promise<boolean>;
  where(id: Id, userId: Id): Prisma.LikeWhereInput;
  data(id: Id, userId: Id): Prisma.LikeUncheckedCreateInput;
}

export const likeTargets: Record<LikeTarget, LikeTargetConfig> = {
  video: {
    exists: videoExists,
    where: (id, userId) => ({ videoId: id, likedById: userId }),
    data: (id, userId) => ({ videoId: id, likedById: userId }),
  },
  comment: {
    exists: commentExists,
    where: (id, userId) => ({ commentId: id, likedById: userId }),
    data: (id, userId) => ({ commentId: id, likedById: userId }),
  },
  tweet: {
    exists: tweetExists,
    where: (id, userId) => ({ tweetId: id, likedById: userId }),
    data: (id, userId) => ({ tweetId: id, likedById: userId }),
  },
};
