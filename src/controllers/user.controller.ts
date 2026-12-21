import jwt from "jsonwebtoken";
import { COOKIE_OPTIONS } from "../constants.js";
import { prisma } from "../db/index.js";
import {
  getAuthUser,
  getTokenSubjectId,
} from "../middlewares/auth.middleware.js";
import { getFieldFilePath } from "../middlewares/multer.middleware.js";
import {
  generateAccessToken,
  generateRefreshToken,
  hashPassword,
  isPasswordCorrect,
  normalizeEmail,
  normalizeFullName,
  normalizeUsername,
  ownerWithNameSelect,
  userPublicOmit,
} from "../models/user.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Body, type Params } from "../utils/asyncHandler.js";
import { uploadOnCloudinary } from "../utils/cloudinary.js";
import { env } from "../utils/env.js";
import { isValidId, type Id } from "../utils/id.js";

const isFilled = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const generateAccessAndRefereshTokens = async (userId: Id) => {
  try {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    await prisma.user.update({
      where: { id: userId },
      data: { refreshToken },
    });

    return { accessToken, refreshToken };
  } catch {
    throw new ApiError(
      500,
      "Something went wrong while generating referesh and access token",
    );
  }
};

const registerUser = asyncHandler<
  Params,
  Body<"fullName" | "email" | "username" | "password">
>(async (req, res) => {
  // get user details from frontend
  // validation - not empty
  // check if user already exists: username, email
  // check for images, check for avatar
  // upload them to cloudinary, avatar
  // create user object - create entry in db
  // remove password and refresh token field from response
  // check for user creation
  // return res

  const { fullName, email, username, password } = req.body;

  if (
    !isFilled(fullName) ||
    !isFilled(email) ||
    !isFilled(username) ||
    !isFilled(password)
  ) {
    throw new ApiError(400, "all field are required");
  }

  const existingUser = await prisma.user.findFirst({
    where: {
      OR: [
        { username: normalizeUsername(username) },
        { email: normalizeEmail(email) },
      ],
    },
    select: { id: true },
  });

  if (existingUser) {
    throw new ApiError(409, "User with same email or username exists");
  }

  const avatarLocalPath = getFieldFilePath(req.files, "avatar");
  const coverImageLocalPath = getFieldFilePath(req.files, "coverImage");

  if (!avatarLocalPath) {
    throw new ApiError(400, "Avatar file is required");
  }

  const avatar = await uploadOnCloudinary(avatarLocalPath);
  if (!avatar?.url) {
    throw new ApiError(
      500,
      "Failed to upload avatar. Check Cloudinary credentials in .env",
    );
  }

  const coverImage = await uploadOnCloudinary(coverImageLocalPath);

  const createdUser = await prisma.user.create({
    data: {
      fullName: normalizeFullName(fullName),
      avatar: avatar.url,
      coverImage: coverImage?.url || "",
      email: normalizeEmail(email),
      password: await hashPassword(password),
      username: normalizeUsername(username),
    },
    omit: userPublicOmit,
  });

  return res
    .status(201)
    .json(new ApiResponse(200, createdUser, "User registred successfully"));
});

const loginUser = asyncHandler<Params, Body<"email" | "username" | "password">>(
  async (req, res) => {
    // req.body -> data
    // validate the data gotten from req.body (check details and pwd check)
    // if not validated throw error
    // if validated create a token JWT
    // return the JWT to the user
    // maybe change the state of user to logged in (optional)

    const { email, username, password } = req.body;

    if (!isFilled(email) && !isFilled(username)) {
      throw new ApiError(400, "username or email is required");
    }

    if (!isFilled(password)) {
      throw new ApiError(400, "password is required");
    }

    // only the identifiers that were sent: Prisma reads { email: undefined } as
    // "no filter", which would match any user
    const identifiers = [
      ...(isFilled(email) ? [{ email: normalizeEmail(email) }] : []),
      ...(isFilled(username)
        ? [{ username: normalizeUsername(username) }]
        : []),
    ];

    const user = await prisma.user.findFirst({ where: { OR: identifiers } });

    if (!user) {
      throw new ApiError(404, "User does not exist");
    }

    if (!(await isPasswordCorrect(password, user.password))) {
      throw new ApiError(401, "Invalid user credentials");
    }

    const { accessToken, refreshToken } = await generateAccessAndRefereshTokens(
      user.id,
    );

    const loggedInUser = await prisma.user.findUnique({
      where: { id: user.id },
      omit: userPublicOmit,
    });

    return res
      .status(200)
      .cookie("accessToken", accessToken, COOKIE_OPTIONS)
      .cookie("refreshToken", refreshToken, COOKIE_OPTIONS)
      .json(
        new ApiResponse(
          200,
          { user: loggedInUser, accessToken, refreshToken },
          "User logged In Successfully",
        ),
      );
  },
);

const logoutUser = asyncHandler(async (req, res) => {
  await prisma.user.update({
    where: { id: getAuthUser(req).id },
    data: { refreshToken: null },
  });

  return res
    .status(200)
    .clearCookie("accessToken", COOKIE_OPTIONS)
    .clearCookie("refreshToken", COOKIE_OPTIONS)
    .json(new ApiResponse(200, {}, "User logged Out"));
});

const refreshAccessToken = asyncHandler<Params, Body<"refreshToken">>(
  async (req, res) => {
    const cookieToken: unknown = req.cookies?.refreshToken;
    const incomingRefreshToken = isFilled(cookieToken)
      ? cookieToken
      : req.body.refreshToken;

    if (!isFilled(incomingRefreshToken)) {
      throw new ApiError(401, "unauthorized request");
    }

    try {
      const decodedToken = jwt.verify(
        incomingRefreshToken,
        env.REFRESH_TOKEN_SECRET,
      );

      const userId = getTokenSubjectId(decodedToken);
      const user = isValidId(userId)
        ? await prisma.user.findUnique({ where: { id: userId } })
        : null;

      if (!user) {
        throw new ApiError(401, "Invalid refresh token");
      }

      if (incomingRefreshToken !== user.refreshToken) {
        throw new ApiError(401, "Refresh token is expired or used");
      }

      const { accessToken, refreshToken } =
        await generateAccessAndRefereshTokens(user.id);

      return res
        .status(200)
        .cookie("accessToken", accessToken, COOKIE_OPTIONS)
        .cookie("refreshToken", refreshToken, COOKIE_OPTIONS)
        .json(
          new ApiResponse(
            200,
            { accessToken, refreshToken },
            "Access token refreshed",
          ),
        );
    } catch (error) {
      throw new ApiError(
        401,
        (error instanceof Error && error.message) || "Invalid refresh token",
      );
    }
  },
);

const changeCurrentPassword = asyncHandler<
  Params,
  Body<"oldPassword" | "newPassword">
>(async (req, res) => {
  const { oldPassword, newPassword } = req.body;

  if (typeof oldPassword !== "string" || typeof newPassword !== "string") {
    throw new ApiError(400, "Invalid old password");
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: getAuthUser(req).id },
  });

  if (!(await isPasswordCorrect(oldPassword, user.password))) {
    throw new ApiError(400, "Invalid old password");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { password: await hashPassword(newPassword) },
  });

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Password changed successfully"));
});

const getCurrentUser = asyncHandler(async (req, res) => {
  return res
    .status(200)
    .json(new ApiResponse(200, getAuthUser(req), "User fetched successfully"));
});

const updateAccountDetails = asyncHandler<Params, Body<"fullName" | "email">>(
  async (req, res) => {
    const { fullName, email } = req.body;

    if (!isFilled(fullName) || !isFilled(email)) {
      throw new ApiError(400, "All fields are required");
    }

    const user = await prisma.user.update({
      where: { id: getAuthUser(req).id },
      data: {
        fullName: normalizeFullName(fullName),
        email: normalizeEmail(email),
      },
      omit: userPublicOmit,
    });

    return res
      .status(200)
      .json(new ApiResponse(200, user, "Account details updated successfully"));
  },
);

const updateUserAvatar = asyncHandler(async (req, res) => {
  const avatarLocalPath = req.file?.path;

  if (!avatarLocalPath) {
    throw new ApiError(400, "Avatar file is missing");
  }

  //TODO: delete old image - assignment

  const avatar = await uploadOnCloudinary(avatarLocalPath);

  if (!avatar?.url) {
    throw new ApiError(400, "Error while uploading on avatar");
  }

  const user = await prisma.user.update({
    where: { id: getAuthUser(req).id },
    data: { avatar: avatar.url },
    omit: userPublicOmit,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, user, "Avatar image updated successfully"));
});

const updateUserCoverImage = asyncHandler(async (req, res) => {
  const coverImageLocalPath = req.file?.path;

  if (!coverImageLocalPath) {
    throw new ApiError(400, "Cover image file is missing");
  }

  //TODO: delete old image - assignment

  const coverImage = await uploadOnCloudinary(coverImageLocalPath);

  if (!coverImage?.url) {
    throw new ApiError(400, "Error while uploading on avatar");
  }

  const user = await prisma.user.update({
    where: { id: getAuthUser(req).id },
    data: { coverImage: coverImage.url },
    omit: userPublicOmit,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, user, "Cover image updated successfully"));
});

const getUserChannelProfile = asyncHandler<Params<"username">>(
  async (req, res) => {
    const { username } = req.params;

    if (!username.trim()) {
      throw new ApiError(400, "username is missing");
    }

    const me = getAuthUser(req);
    const channel = await prisma.user.findUnique({
      where: { username: username.toLowerCase() },
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        avatar: true,
        coverImage: true,
        _count: { select: { subscribers: true, subscriptions: true } },
        // non-empty only if the logged-in user subscribes to this channel
        subscribers: {
          where: { subscriberId: me.id },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!channel) {
      throw new ApiError(404, "channel does not exists");
    }

    const { _count, subscribers, ...profile } = channel;
    const data = {
      ...profile,
      subscribersCount: _count.subscribers,
      channelsSubscribedToCount: _count.subscriptions,
      isSubscribed: subscribers.length > 0,
    };

    return res
      .status(200)
      .json(new ApiResponse(200, data, "User channel fetched successfully"));
  },
);

const getWatchHistory = asyncHandler(async (req, res) => {
  const entries = await prisma.watchHistoryEntry.findMany({
    where: { userId: getAuthUser(req).id },
    orderBy: { watchedAt: "asc" },
    select: {
      video: { include: { owner: { select: ownerWithNameSelect } } },
    },
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      entries.map((entry) => entry.video),
      "Watch history fetched successfully",
    ),
  );
});

export {
  registerUser,
  loginUser,
  logoutUser,
  refreshAccessToken,
  changeCurrentPassword,
  getCurrentUser,
  updateAccountDetails,
  updateUserAvatar,
  updateUserCoverImage,
  getUserChannelProfile,
  getWatchHistory,
};
