import type { Prisma } from "../generated/prisma/client.js";

export const playlistWithVideoIdsInclude = {
  entries: {
    orderBy: [{ addedAt: "asc" }, { videoId: "asc" }],
    select: { videoId: true },
  },
} satisfies Prisma.PlaylistInclude;

type PlaylistWithVideoIds = Prisma.PlaylistGetPayload<{
  include: typeof playlistWithVideoIdsInclude;
}>;

// mutation responses keep the `videos: [ids]` field
export const toPlaylistResponse = ({
  entries,
  ...playlist
}: PlaylistWithVideoIds) => ({
  ...playlist,
  videos: entries.map((entry) => entry.videoId),
});
