import type { AuthUser } from "./auth.js";

declare global {
  // Express's own augmentation point (the same one @types/multer uses)
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
