import type { Id } from "../utils/id.js";

export type { AuthUser } from "../models/user.model.js";

export interface AccessTokenPayload {
  _id: Id;
  email: string;
  username: string;
  fullName: string;
}

export interface RefreshTokenPayload {
  _id: Id;
}
