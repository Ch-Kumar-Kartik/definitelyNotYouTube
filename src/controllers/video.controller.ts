import fs from "fs";
import { prisma } from "../db/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { getFieldFilePath } from "../middlewares/multer.middleware.js";
import { ownerWithNameSelect } from "../models/user.model.js";
import { videoListSelect } from "../models/video.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import {
  asyncHandler,
  type Body,
  type Params,
  type Query,
} from "../utils/asyncHandler.js";
import { uploadOnCloudinary } from "../utils/cloudinary.js";
import { parseId, type Id } from "../utils/id.js";
import { buildPage, toSkipTake } from "../utils/paginate.js";

// multer saves uploads in public/temp before the handler runs, so any early exit must delete them
// (uploadOnCloudinary already deletes the files it uploads, hence the existsSync check)
const removeTempFiles = (...paths: Array<string | undefined>) => {
  for (const path of paths) {
    if (path && fs.existsSync(path)) fs.unlinkSync(path);
  }
};

// returns the video if the logged-in user owns it, otherwise throws 400 / 404 / 403
async function getOwnedVideo(videoId: unknown, userId: Id) {
  const id = parseId(videoId, "Invalid video ID");
  const video = await prisma.video.findUnique({ where: { id } });
  if (video === null) {
    throw new ApiError(404, "Video not found");
  }
  if (video.ownerId !== userId) {
    throw new ApiError(403, "You can't modify this video");
  }
  return video;
}

const SORT_FIELDS = ["createdAt", "views", "duration", "title"] as const;
type SortField = (typeof SORT_FIELDS)[number];
const isSortField = (value: unknown): value is SortField =>
  (SORT_FIELDS as readonly unknown[]).includes(value);

const getAllVideos = asyncHandler<
  Params,
  Body,
  Query<"page" | "limit" | "query" | "sortBy" | "sortType" | "userId">
>(async (req, res) => {
  const { page = 1, limit = 10, query, sortBy, sortType, userId } = req.query;

  const pageNum = Math.max(parseInt(String(page)) || 1, 1);
  const limitNum = Math.min(Math.max(parseInt(String(limit)) || 10, 1), 100);

  // only published videos, unless a user is looking at their own channel
  const where: Prisma.VideoWhereInput = { isPublished: true };

  if (userId !== undefined) {
    const ownerId = parseId(userId, "Invalid user ID");
    where.ownerId = ownerId;
    if (ownerId === getAuthUser(req).id) {
      delete where.isPublished;
    }
  }

  if (typeof query === "string" && query.trim()) {
    // escape LIKE wildcards so the search text is matched literally
    const text = query.trim().replace(/[\\%_]/g, "\\$&");
    where.OR = [
      { title: { contains: text, mode: "insensitive" } },
      { description: { contains: text, mode: "insensitive" } },
    ];
  }

  // only sort by whitelisted fields
  const sortField = isSortField(sortBy) ? sortBy : "createdAt";
  const sortDirection = sortType === "asc" ? "asc" : "desc";

  const [totalDocs, docs] = await prisma.$transaction([
    prisma.video.count({ where }),
    prisma.video.findMany({
      where,
      orderBy: [
        // sortField is whitelisted above
        { [sortField]: sortDirection },
        // tie-break, so pages do not overlap
        { id: "asc" },
      ],
      ...toSkipTake(pageNum, limitNum),
      select: videoListSelect,
    }),
  ]);

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        buildPage(docs, totalDocs, pageNum, limitNum),
        "Videos fetched successfully",
      ),
    );
});

const publishAVideo = asyncHandler<Params, Body<"title" | "description">>(
  async (req, res) => {
    const { title, description } = req.body;
    const videoLocalPath = getFieldFilePath(req.files, "videoFile");
    const thumbnailLocalPath = getFieldFilePath(req.files, "thumbnail");

    try {
      if (typeof title !== "string" || !title.trim()) {
        throw new ApiError(400, "Title is required");
      }
      if (typeof description !== "string" || !description.trim()) {
        throw new ApiError(400, "Description is required");
      }
      if (!videoLocalPath || !thumbnailLocalPath) {
        throw new ApiError(
          400,
          "Both a video file and a thumbnail are required",
        );
      }

      const videoUpload = await uploadOnCloudinary(videoLocalPath);
      if (!videoUpload?.url) {
        throw new ApiError(500, "Failed to upload the video");
      }
      const thumbnailUpload = await uploadOnCloudinary(thumbnailLocalPath);
      if (!thumbnailUpload?.url) {
        throw new ApiError(500, "Failed to upload the thumbnail");
      }

      // Cloudinary only reports a duration for audio and video
      const duration: unknown = videoUpload.duration;

      const video = await prisma.video.create({
        data: {
          videoFile: videoUpload.url,
          thumbnail: thumbnailUpload.url,
          title: title.trim(),
          description: description.trim(),
          duration: typeof duration === "number" ? duration : 0,
          ownerId: getAuthUser(req).id,
        },
      });

      return res
        .status(201)
        .json(new ApiResponse(201, video, "Video published successfully"));
    } catch (error) {
      removeTempFiles(videoLocalPath, thumbnailLocalPath);
      throw error;
    }
  },
);

const getVideoById = asyncHandler<Params<"videoId">>(async (req, res) => {
  const id = parseId(req.params.videoId, "Invalid video ID");
  const userId = getAuthUser(req).id;

  const video = await prisma.video.findUnique({ where: { id } });
  // an unpublished video is visible only to its owner (reported as 404 to everyone else)
  if (video === null || (!video.isPublished && video.ownerId !== userId)) {
    throw new ApiError(404, "Video not found");
  }

  // count the view and return the updated video with the uploader's details
  const updatedVideo = await prisma.video.update({
    where: { id },
    data: { views: { increment: 1 } },
    include: { owner: { select: ownerWithNameSelect } },
  });

  // record it in the viewer's watch history; watching again moves it to the end
  await prisma.watchHistoryEntry.upsert({
    where: { userId_videoId: { userId, videoId: id } },
    create: { userId, videoId: id },
    update: { watchedAt: new Date() },
  });

  return res
    .status(200)
    .json(new ApiResponse(200, updatedVideo, "Video fetched successfully"));
});

const updateVideo = asyncHandler<
  Params<"videoId">,
  Body<"title" | "description">
>(async (req, res) => {
  const { title, description } = req.body;
  const thumbnailLocalPath = req.file?.path;

  try {
    if (
      title === undefined &&
      description === undefined &&
      !thumbnailLocalPath
    ) {
      throw new ApiError(
        400,
        "Provide a title, description or thumbnail to update",
      );
    }

    // only the fields that were sent are changed
    const fields: Prisma.VideoUpdateInput = {};
    if (title !== undefined) {
      if (typeof title !== "string" || !title.trim()) {
        throw new ApiError(400, "Title must be a non-empty string");
      }
      fields.title = title.trim();
    }
    if (description !== undefined) {
      if (typeof description !== "string" || !description.trim()) {
        throw new ApiError(400, "Description must be a non-empty string");
      }
      fields.description = description.trim();
    }

    const video = await getOwnedVideo(req.params.videoId, getAuthUser(req).id);

    if (thumbnailLocalPath) {
      const thumbnailUpload = await uploadOnCloudinary(thumbnailLocalPath);
      if (!thumbnailUpload?.url) {
        throw new ApiError(500, "Failed to upload the thumbnail");
      }
      fields.thumbnail = thumbnailUpload.url;
    }

    const updatedVideo = await prisma.video.update({
      where: { id: video.id },
      data: fields,
    });

    return res
      .status(200)
      .json(new ApiResponse(200, updatedVideo, "Video updated successfully"));
  } catch (error) {
    removeTempFiles(thumbnailLocalPath);
    throw error;
  }
});

const deleteVideo = asyncHandler<Params<"videoId">>(async (req, res) => {
  const video = await getOwnedVideo(req.params.videoId, getAuthUser(req).id);
  // comments, likes, playlist entries and history rows are removed by cascade
  await prisma.video.delete({ where: { id: video.id } });

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Video deleted successfully"));
});

const togglePublishStatus = asyncHandler<Params<"videoId">>(
  async (req, res) => {
    const video = await getOwnedVideo(req.params.videoId, getAuthUser(req).id);
    const { isPublished } = await prisma.video.update({
      where: { id: video.id },
      data: { isPublished: !video.isPublished },
    });

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { isPublished },
          isPublished ? "Video published" : "Video unpublished",
        ),
      );
  },
);

export {
  getAllVideos,
  publishAVideo,
  getVideoById,
  updateVideo,
  deleteVideo,
  togglePublishStatus,
};
