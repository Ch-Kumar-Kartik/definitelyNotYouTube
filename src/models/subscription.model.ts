import type { Prisma } from "../generated/prisma/client.js";

// used for both sides: the subscriber and the channel
export const subscriptionUserSelect = {
  id: true,
  username: true,
  fullName: true,
  avatar: true,
} as const satisfies Prisma.UserSelect;
