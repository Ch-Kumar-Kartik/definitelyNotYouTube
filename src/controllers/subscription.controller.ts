import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { subscriptionUserSelect } from "../models/subscription.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Params } from "../utils/asyncHandler.js";
import { parseId } from "../utils/id.js";

const toggleSubscription = asyncHandler<Params<"channelId">>(
  async (req, res) => {
    const userId = getAuthUser(req).id;
    const channelId = parseId(req.params.channelId, "Invalid channel ID");

    // a user can't subscribe to their own channel
    if (userId === channelId) {
      throw new ApiError(400, "You can't subscribe to your own channel");
    }

    if ((await prisma.user.count({ where: { id: channelId } })) === 0) {
      throw new ApiError(404, "Channel not found");
    }

    // if a subscription exists remove it, otherwise create one
    const pair = { subscriberId: userId, channelId };
    const { count } = await prisma.subscription.deleteMany({ where: pair });
    const isSubscribed = count === 0;
    if (isSubscribed) {
      await prisma.subscription.create({ data: pair });
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { isSubscribed },
          isSubscribed
            ? "Subscribed successfully"
            : "Unsubscribed successfully",
        ),
      );
  },
);

// controller to return subscriber list of a channel
const getUserChannelSubscribers = asyncHandler<Params<"channelId">>(
  async (req, res) => {
    const channelId = parseId(req.params.channelId, "Invalid channel ID");

    const rows = await prisma.subscription.findMany({
      where: { channelId },
      orderBy: { createdAt: "desc" },
      select: {
        createdAt: true,
        subscriber: { select: subscriptionUserSelect },
      },
    });
    const subscribers = rows.map((row) => ({
      subscribedAt: row.createdAt,
      subscriber: row.subscriber,
    }));

    return res
      .status(200)
      .json(
        new ApiResponse(200, subscribers, "Subscribers fetched successfully"),
      );
  },
);

// controller to return channel list to which user has subscribed
const getSubscribedChannels = asyncHandler<Params<"subscriberId">>(
  async (req, res) => {
    const subscriberId = parseId(
      req.params.subscriberId,
      "Invalid subscriber ID",
    );

    const rows = await prisma.subscription.findMany({
      where: { subscriberId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, channel: { select: subscriptionUserSelect } },
    });
    const channels = rows.map((row) => ({
      subscribedAt: row.createdAt,
      channel: row.channel,
    }));

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          channels,
          "Subscribed channels fetched successfully",
        ),
      );
  },
);

export { toggleSubscription, getUserChannelSubscribers, getSubscribedChannels };
