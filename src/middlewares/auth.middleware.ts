import jwt, { type JwtPayload } from "jsonwebtoken";
import { User } from "../models/user.model.js";
import type { AuthUser } from "../types/auth.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { env } from "../utils/env.js";

// the user id stored in the token's `_id` claim, if there is one
export const getTokenSubjectId = (
  decoded: string | JwtPayload,
): string | undefined => {
  if (typeof decoded !== "object") return undefined;
  const id: unknown = decoded["_id"];
  return typeof id === "string" ? id : undefined;
};

// the logged-in user set by verifyJWT; throws 401 if the route forgot verifyJWT
export const getAuthUser = (req: { user?: AuthUser }): AuthUser => {
  if (!req.user) {
    throw new ApiError(401, "Unauthorized request");
  }
  return req.user;
};

export const verifyJWT = asyncHandler(async (req, _res, next) => {
  try {
    const cookieToken: unknown = req.cookies?.accessToken;
    const token =
      (typeof cookieToken === "string" && cookieToken) ||
      req.header("Authorization")?.replace("Bearer ", "");

    if (!token) {
      throw new ApiError(401, "Unauthorized request");
    }

    const decodedToken = jwt.verify(token, env.ACCESS_TOKEN_SECRET);

    // the JS Mongoose model is untyped here; the lookup moves to Prisma in T2.2
    const user: unknown = await User.findById(
      getTokenSubjectId(decodedToken),
    ).select("-password -refreshToken");

    if (!user) {
      throw new ApiError(401, "Invalid Access Token");
    }

    req.user = user;
    next();
  } catch (error) {
    throw new ApiError(
      401,
      (error instanceof Error && error.message) || "Invalid access token",
    );
  }
});
