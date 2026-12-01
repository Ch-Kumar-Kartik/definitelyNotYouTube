import type { CookieOptions } from "express";

export const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
} as const satisfies CookieOptions;
