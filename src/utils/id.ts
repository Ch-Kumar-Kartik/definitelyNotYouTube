import { ApiError } from "./ApiError.js";

export type Id = string;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isValidId = (value: unknown): value is Id =>
  typeof value === "string" && UUID.test(value);

/*
    Every id from params, query or a token goes through here before it reaches
    Prisma: a malformed value sent to a uuid column is a database error (500).
    Lowercased so that === comparisons with ids read from the database work.
*/
export const parseId = (raw: unknown, message: string): Id => {
  if (!isValidId(raw)) {
    throw new ApiError(400, message);
  }
  return raw.toLowerCase();
};
