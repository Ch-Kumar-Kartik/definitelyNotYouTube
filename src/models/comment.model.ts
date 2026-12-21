import { prisma } from "../db/index.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Id } from "../utils/id.js";
import { ownerBriefSelect } from "./user.model.js";

export const commentListSelect = {
  id: true,
  content: true,
  createdAt: true,
  owner: { select: ownerBriefSelect },
} as const satisfies Prisma.CommentSelect;

export const commentExists = async (id: Id): Promise<boolean> =>
  (await prisma.comment.count({ where: { id } })) > 0;
