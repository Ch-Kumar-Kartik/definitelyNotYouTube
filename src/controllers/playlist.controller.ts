import { prisma } from "../db/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import {
  playlistWithVideoIdsInclude,
  toPlaylistResponse,
} from "../models/playlist.model.js";
import { ownerBriefSelect } from "../models/user.model.js";
import { videoCardSelect, videoExists } from "../models/video.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Body, type Params } from "../utils/asyncHandler.js";
import { parseId, type Id } from "../utils/id.js";

// helper function :
// takes the playlistId and the logged-in user's id
async function helper(playlistId: unknown, userId: Id) {
  // validate the playlist id => if invalid, throw 400 via ApiError
  const id = parseId(playlistId, "Invalid playlist ID");
  // check the playlist exists => if not found, throw 404 via ApiError
  const playlist = await prisma.playlist.findUnique({ where: { id } });
  if (playlist === null) {
    throw new ApiError(404, "Playlist does not exist");
  }
  // ownership check => if the owner is someone else, throw 403 via ApiError
  if (playlist.ownerId !== userId) {
    throw new ApiError(403, "Logged in user can't access this playlist");
  }
  // return the playlist so the handler can use it
  return playlist;
  // used only by the handlers that change a playlist (update, delete, add video, remove video)
  // createPlaylist has no existing playlist, and getUserPlaylists / getPlaylistById are reads, so they don't use this helper
}

const createPlaylist = asyncHandler<Params, Body<"name" | "description">>(
  async (req, res) => {
    const { name, description } = req.body;

    // validate name and description: each must be a non-empty string (trim them), throw 400 if not
    if (typeof name !== "string" || !name.trim()) {
      throw new ApiError(400, "Playlist name is required");
    }

    if (typeof description !== "string" || !description.trim()) {
      throw new ApiError(400, "Playlist description is required");
    }

    // the owner comes from the logged-in user, never from req.body
    const playlist = await prisma.playlist.create({
      data: {
        name: name.trim(),
        description: description.trim(),
        ownerId: getAuthUser(req).id,
      },
      include: playlistWithVideoIdsInclude,
    });

    // return the new playlist with a creation status code (201)
    return res
      .status(201)
      .json(
        new ApiResponse(
          201,
          toPlaylistResponse(playlist),
          "Playlist created successfully",
        ),
      );
  },
);

const getUserPlaylists = asyncHandler<Params<"userId">>(async (req, res) => {
  // no ownership check: any user's playlists can be viewed
  const userId = parseId(req.params.userId, "Not a valid ID");

  // an unknown user has no playlists, so this returns an empty list
  const rows = await prisma.playlist.findMany({
    where: { ownerId: userId },
    // newest first
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { entries: true } },
      // the first video added supplies the cover thumbnail
      entries: {
        orderBy: [{ addedAt: "asc" }, { videoId: "asc" }],
        take: 1,
        select: { video: { select: { thumbnail: true } } },
      },
    },
  });

  // `thumbnail` is undefined for an empty playlist, so JSON leaves the key out
  const playlists = rows.map(({ _count, entries, ...playlist }) => ({
    ...playlist,
    totalVideos: _count.entries,
    thumbnail: entries[0]?.video.thumbnail,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, playlists, "Playlists fetched"));
});

const getPlaylistById = asyncHandler<Params<"playlistId">>(async (req, res) => {
  // no ownership check: this is a read
  const id = parseId(req.params.playlistId, "Not a valid ID");

  const playlist = await prisma.playlist.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      owner: { select: ownerBriefSelect },
      // published videos only, in the order they were added
      entries: {
        where: { video: { isPublished: true } },
        orderBy: [{ addedAt: "asc" }, { videoId: "asc" }],
        select: { video: { select: videoCardSelect } },
      },
    },
  });

  if (!playlist) {
    throw new ApiError(404, "Playlist not found");
  }

  const { entries, ...rest } = playlist;
  const data = {
    ...rest,
    videos: entries.map((entry) => entry.video),
    totalVideos: entries.length,
  };

  return res.status(200).json(new ApiResponse(200, data, "Playlist fetched"));
});

// changes a playlist's videos and bumps its updatedAt in one transaction
const changeEntries = async (
  playlistId: Id,
  change: Prisma.PrismaPromise<Prisma.BatchPayload>,
) => {
  const [, playlist] = await prisma.$transaction([
    change,
    prisma.playlist.update({
      where: { id: playlistId },
      data: { updatedAt: new Date() },
      include: playlistWithVideoIdsInclude,
    }),
  ]);
  return toPlaylistResponse(playlist);
};

const addVideoToPlaylist = asyncHandler<Params<"playlistId" | "videoId">>(
  async (req, res) => {
    // the helper only validates the playlist id
    const videoId = parseId(req.params.videoId, "Invalid video ID");
    if (!(await videoExists(videoId))) {
      throw new ApiError(404, "Video does not exist");
    }
    const { id: playlistId } = await helper(
      req.params.playlistId,
      getAuthUser(req).id,
    );

    // skipDuplicates: adding the same video twice keeps one entry
    const updated = await changeEntries(
      playlistId,
      prisma.playlistVideo.createMany({
        data: [{ playlistId, videoId }],
        skipDuplicates: true,
      }),
    );

    return res
      .status(200)
      .json(
        new ApiResponse(200, updated, "Video added to playlist successfully"),
      );
  },
);

const removeVideoFromPlaylist = asyncHandler<Params<"playlistId" | "videoId">>(
  async (req, res) => {
    const videoId = parseId(req.params.videoId, "Invalid video ID");
    const { id: playlistId } = await helper(
      req.params.playlistId,
      getAuthUser(req).id,
    );

    // removing a video that is not in the playlist counts as success
    const updated = await changeEntries(
      playlistId,
      prisma.playlistVideo.deleteMany({ where: { playlistId, videoId } }),
    );

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          updated,
          "Video removed from playlist successfully",
        ),
      );
  },
);

const deletePlaylist = asyncHandler<Params<"playlistId">>(async (req, res) => {
  const { id } = await helper(req.params.playlistId, getAuthUser(req).id);
  await prisma.playlist.delete({ where: { id } });

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Playlist deleted successfully"));
});

const updatePlaylist = asyncHandler<
  Params<"playlistId">,
  Body<"name" | "description">
>(async (req, res) => {
  const { name, description } = req.body;

  // at least one must be sent; each one that is sent must be a non-empty string
  if (name === undefined && description === undefined) {
    throw new ApiError(400, "Provide a name or a description to update");
  }
  // fields collects only what is being changed; owner and videos are never read from req.body
  const fields: Prisma.PlaylistUpdateInput = {};
  if (name !== undefined) {
    if (typeof name !== "string" || !name.trim()) {
      throw new ApiError(400, "Playlist name must be a non-empty string");
    }
    fields.name = name.trim();
  }
  if (description !== undefined) {
    if (typeof description !== "string" || !description.trim()) {
      throw new ApiError(
        400,
        "Playlist description must be a non-empty string",
      );
    }
    fields.description = description.trim();
  }

  const { id } = await helper(req.params.playlistId, getAuthUser(req).id);
  const updated = await prisma.playlist.update({
    where: { id },
    data: fields,
    include: playlistWithVideoIdsInclude,
  });

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        toPlaylistResponse(updated),
        "Playlist updated successfully",
      ),
    );
});

export {
  createPlaylist,
  getUserPlaylists,
  getPlaylistById,
  addVideoToPlaylist,
  removeVideoFromPlaylist,
  deletePlaylist,
  updatePlaylist,
};
