import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { likeTargets, type LikeTarget } from "../models/like.model.js";
import { videoCardSelect } from "../models/video.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Params } from "../utils/asyncHandler.js";
import { parseId, type Id } from "../utils/id.js";

// returns the new state: true if the target is now liked
const toggleLike = async (
  target: LikeTarget,
  targetId: unknown,
  userId: Id,
): Promise<boolean> => {
  const config = likeTargets[target];
  // validate targetId, throw 400 if invalid
  const id = parseId(targetId, `Invalid ${target} ID`);
  // check the target exists, throw 404 if not
  if (!(await config.exists(id))) {
    throw new ApiError(404, `${target} not found`);
  }

  // try to remove the existing like for this target and user
  const { count } = await prisma.like.deleteMany({
    where: config.where(id, userId),
  });
  if (count > 0) return false;

  // otherwise create a like for this target and user
  await prisma.like.create({ data: config.data(id, userId) });
  return true;
};

const toggleVideoLike = asyncHandler<Params<"videoId">>(async (req, res) => {
  const isLiked = await toggleLike(
    "video",
    req.params.videoId,
    getAuthUser(req).id,
  );

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { isLiked },
        isLiked ? "Video liked successfully" : "Video unliked successfully",
      ),
    );
});

const toggleCommentLike = asyncHandler<Params<"commentId">>(
  async (req, res) => {
    const isLiked = await toggleLike(
      "comment",
      req.params.commentId,
      getAuthUser(req).id,
    );

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { isLiked },
          isLiked
            ? "Comment liked successfully"
            : "Comment unliked successfully",
        ),
      );
  },
);

const toggleTweetLike = asyncHandler<Params<"tweetId">>(async (req, res) => {
  const isLiked = await toggleLike(
    "tweet",
    req.params.tweetId,
    getAuthUser(req).id,
  );

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { isLiked },
        isLiked ? "Tweet liked successfully" : "Tweet unliked successfully",
      ),
    );
});

const getLikedVideos = asyncHandler(async (req, res) => {
  // the relation filter skips comment/tweet likes and unpublished videos
  const likes = await prisma.like.findMany({
    where: {
      likedById: getAuthUser(req).id,
      video: { is: { isPublished: true } },
    },
    // most recently liked first
    orderBy: { createdAt: "desc" },
    select: { video: { select: videoCardSelect } },
  });
  const videos = likes.flatMap((like) => (like.video ? [like.video] : []));

  return res
    .status(200)
    .json(new ApiResponse(200, videos, "Liked videos fetched successfully"));

  // optional: add pagination later
});

export { toggleCommentLike, toggleTweetLike, toggleVideoLike, getLikedVideos };
