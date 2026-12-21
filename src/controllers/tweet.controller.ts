import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { tweetOwnerInclude } from "../models/tweet.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Body, type Params } from "../utils/asyncHandler.js";
import { parseId, type Id } from "../utils/id.js";

// returns the tweet if the logged-in user owns it, otherwise throws 400 / 404 / 403
async function getOwnedTweet(tweetId: unknown, userId: Id) {
  const id = parseId(tweetId, "Invalid tweet ID");
  const tweet = await prisma.tweet.findUnique({ where: { id } });
  if (tweet === null) {
    throw new ApiError(404, "Tweet not found");
  }
  if (tweet.ownerId !== userId) {
    throw new ApiError(403, "You can't modify this tweet");
  }
  return tweet;
}

const createTweet = asyncHandler<Params, Body<"content">>(async (req, res) => {
  const { content } = req.body;

  if (typeof content !== "string" || !content.trim()) {
    throw new ApiError(400, "Tweet content is required");
  }

  // the owner always comes from the logged-in user, never from req.body
  const tweet = await prisma.tweet.create({
    data: { content: content.trim(), ownerId: getAuthUser(req).id },
  });

  return res
    .status(201)
    .json(new ApiResponse(201, tweet, "Tweet created successfully"));
});

const getUserTweets = asyncHandler<Params<"userId">>(async (req, res) => {
  const userId = parseId(req.params.userId, "Invalid user ID");

  // an unknown user simply has no tweets, so an empty list is returned
  const tweets = await prisma.tweet.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: "desc" },
    include: tweetOwnerInclude,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, tweets, "Tweets fetched successfully"));
});

const updateTweet = asyncHandler<Params<"tweetId">, Body<"content">>(
  async (req, res) => {
    const { content } = req.body;

    if (typeof content !== "string" || !content.trim()) {
      throw new ApiError(400, "Tweet content is required");
    }

    const tweet = await getOwnedTweet(req.params.tweetId, getAuthUser(req).id);
    const updated = await prisma.tweet.update({
      where: { id: tweet.id },
      data: { content: content.trim() },
    });

    return res
      .status(200)
      .json(new ApiResponse(200, updated, "Tweet updated successfully"));
  },
);

const deleteTweet = asyncHandler<Params<"tweetId">>(async (req, res) => {
  const tweet = await getOwnedTweet(req.params.tweetId, getAuthUser(req).id);
  await prisma.tweet.delete({ where: { id: tweet.id } });

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Tweet deleted successfully"));
});

export { createTweet, getUserTweets, updateTweet, deleteTweet };
