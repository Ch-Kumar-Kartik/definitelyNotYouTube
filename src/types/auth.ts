// replaced in T2.2 by the Prisma-derived user type (password and refreshToken omitted)
export type AuthUser = unknown;

export interface AccessTokenPayload {
  _id: string;
  email: string;
  username: string;
  fullName: string;
}

export interface RefreshTokenPayload {
  _id: string;
}
