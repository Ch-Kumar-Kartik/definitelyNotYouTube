import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const getChannelStats = asyncHandler(async (req, res) => {
  // the dashboard always shows the logged-in user's own channel
  const userId = getAuthUser(req).id;

  const [totalVideos, views, totalLikes, totalSubscribers] = await Promise.all([
    // every video this user owns (published and unpublished)
    prisma.video.count({ where: { ownerId: userId } }),
    prisma.video.aggregate({
      where: { ownerId: userId },
      _sum: { views: true },
    }),
    // likes on this user's videos (not on comments or tweets)
    prisma.like.count({ where: { video: { is: { ownerId: userId } } } }),
    // subscriptions where this user is the channel
    prisma.subscription.count({ where: { channelId: userId } }),
  ]);

  const stats = {
    totalVideos,
    // the sum is null for a user with no videos
    totalViews: views._sum.views ?? 0,
    totalLikes,
    totalSubscribers,
  };

  return res
    .status(200)
    .json(new ApiResponse(200, stats, "Channel stats fetched successfully"));
});

const getChannelVideos = asyncHandler(async (req, res) => {
  // every video this user owns, including unpublished ones, newest first
  const videos = await prisma.video.findMany({
    where: { ownerId: getAuthUser(req).id },
    orderBy: { createdAt: "desc" },
  });

  return res
    .status(200)
    .json(new ApiResponse(200, videos, "Channel videos fetched successfully"));
});

export { getChannelStats, getChannelVideos };
