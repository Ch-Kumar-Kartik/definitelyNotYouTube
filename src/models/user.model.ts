import bcrypt from "bcrypt";
import jwt, { type SignOptions } from "jsonwebtoken";
import { prisma } from "../db/index.js";
import type { Prisma, User } from "../generated/prisma/client.js";
import type { AccessTokenPayload, RefreshTokenPayload } from "../types/auth.js";
import { env } from "../utils/env.js";
import type { Id } from "../utils/id.js";

export const userPublicOmit = {
  password: true,
  refreshToken: true,
} as const satisfies Prisma.UserOmit;

export const ownerBriefSelect = {
  id: true,
  username: true,
  avatar: true,
} as const satisfies Prisma.UserSelect;

export const ownerWithNameSelect = {
  id: true,
  username: true,
  fullName: true,
  avatar: true,
} as const satisfies Prisma.UserSelect;

export type AuthUser = Prisma.UserGetPayload<{ omit: typeof userPublicOmit }>;

// these replace the schema setters; apply them to writes and to lookups
export const normalizeUsername = (value: string): string =>
  value.trim().toLowerCase();
export const normalizeEmail = (value: string): string => value.trim();
export const normalizeFullName = (value: string): string => value.trim();

// hashing is explicit: call this wherever a password is stored
export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, 10);

export const isPasswordCorrect = (
  password: string,
  hash: string,
): Promise<boolean> => bcrypt.compare(password, hash);

export const generateAccessToken = (
  user: Pick<User, "id" | "email" | "username" | "fullName">,
): string => {
  const payload: AccessTokenPayload = {
    _id: user.id,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
  };
  return jwt.sign(payload, env.ACCESS_TOKEN_SECRET, {
    // the env value is an `ms` string such as "1d", which the type cannot check
    expiresIn: env.ACCESS_TOKEN_EXPIRY as SignOptions["expiresIn"],
  });
};

export const generateRefreshToken = (user: Pick<User, "id">): string => {
  const payload: RefreshTokenPayload = { _id: user.id };
  return jwt.sign(payload, env.REFRESH_TOKEN_SECRET, {
    // same as above
    expiresIn: env.REFRESH_TOKEN_EXPIRY as SignOptions["expiresIn"],
  });
};

export const findAuthUserById = (id: Id): Promise<AuthUser | null> =>
  prisma.user.findUnique({ where: { id }, omit: userPublicOmit });
