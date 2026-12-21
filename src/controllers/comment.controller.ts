import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { commentListSelect } from "../models/comment.model.js";
import { videoExists } from "../models/video.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import {
  asyncHandler,
  type Body,
  type Params,
  type Query,
} from "../utils/asyncHandler.js";
import { parseId } from "../utils/id.js";
import { buildPage, toSkipTake } from "../utils/paginate.js";

const getVideoComments = asyncHandler<
  Params<"videoId">,
  Body,
  Query<"page" | "limit">
>(async (req, res) => {
  const { page = 1, limit = 10 } = req.query;
  // convert query strings to numbers once, then use these everywhere below
  const pageNum = Number(page);
  const limitNum = Number(limit);

  // NaN and fractions like 2.5 fail Number.isInteger
  if (!Number.isInteger(pageNum) || pageNum < 1) {
    throw new ApiError(400, "page must be a positive integer");
  }
  if (!Number.isInteger(limitNum) || limitNum < 1 || limitNum > 100) {
    throw new ApiError(400, "limit must be an integer between 1 and 100");
  }

  const videoId = parseId(req.params.videoId, "Invalid video ID");

  // one transaction, so the count and the page agree with each other
  const [totalDocs, docs] = await prisma.$transaction([
    prisma.comment.count({ where: { videoId } }),
    prisma.comment.findMany({
      where: { videoId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pageNum, limitNum),
      select: commentListSelect,
    }),
  ]);

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        buildPage(docs, totalDocs, pageNum, limitNum),
        "Comments fetched successfully",
      ),
    );
});

const addComment = asyncHandler<Params<"videoId">, Body<"content">>(
  async (req, res) => {
    const videoId = parseId(req.params.videoId, "Invalid video ID");
    const { content } = req.body;

    if (!(await videoExists(videoId))) {
      throw new ApiError(404, "Video not found");
    }

    if (typeof content !== "string" || !content.trim()) {
      throw new ApiError(400, "Comment content is required");
    }

    const comment = await prisma.comment.create({
      data: {
        content: content.trim(),
        videoId,
        ownerId: getAuthUser(req).id,
      },
    });

    return res
      .status(201)
      .json(new ApiResponse(201, comment, "Comment added successfully"));
  },
);

const updateComment = asyncHandler<Params<"commentId">, Body<"content">>(
  async (req, res) => {
    const id = parseId(req.params.commentId, "Invalid comment ID");
    const { content } = req.body;

    if (typeof content !== "string" || !content.trim()) {
      throw new ApiError(400, "Comment content is required");
    }

    const comment = await prisma.comment.findUnique({ where: { id } });
    if (!comment) {
      throw new ApiError(404, "Comment not found");
    }

    if (comment.ownerId !== getAuthUser(req).id) {
      throw new ApiError(403, "You are not allowed to update this comment");
    }

    const updated = await prisma.comment.update({
      where: { id },
      data: { content: content.trim() },
    });

    return res
      .status(200)
      .json(new ApiResponse(200, updated, "Comment updated successfully"));
  },
);

const deleteComment = asyncHandler<Params<"commentId">>(async (req, res) => {
  const id = parseId(req.params.commentId, "Invalid comment ID");

  const comment = await prisma.comment.findUnique({ where: { id } });
  if (!comment) {
    throw new ApiError(404, "Comment not found");
  }

  if (comment.ownerId !== getAuthUser(req).id) {
    throw new ApiError(403, "You are not allowed to delete this comment");
  }

  await prisma.comment.delete({ where: { id } });

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Comment deleted successfully"));
});

export { getVideoComments, addComment, updateComment, deleteComment };
