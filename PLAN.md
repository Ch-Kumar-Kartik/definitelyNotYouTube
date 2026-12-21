# PLAN.md: vid-tube port to strict TypeScript and PostgreSQL/Prisma

Status: architecture plan. Sonnet carries it out one task at a time.
Prepared 2026-12-01 from the original repo at `~/Projects/vid-tube` (commit `598d3bc` plus the uncommitted edits to `learnings.md`).
Each package version below was checked against the npm registry on that date.

---

## 0. Context and ground rules

`vid-tube` is an Express 5 backend in ESM JavaScript, backed by MongoDB/Mongoose 9. This plan ports it to strict TypeScript and moves persistence to PostgreSQL through Prisma 7.

The new repository (`vid-tube-new`, this worktree) contains only an empty `README.md`. The first task therefore copies the original code in as a baseline commit, so every later change shows up as a diff.

Ground rules for every task:

1. **Directory layout is frozen.** Every `src/**/x.js` becomes `src/**/x.ts`. The only additions allowed are the ones this plan names:
   - `src/types/`
   - `src/utils/env.ts`, `src/utils/paginate.ts`, `src/utils/id.ts`
   - `src/generated/` (Prisma output, gitignored)
   - top-level `prisma/`, `prisma.config.ts`, `tsconfig*.json`, `eslint.config.js`, `scripts/`, `tests/`, `docker-compose.yml`
2. **Use `git mv` for each file.** Rename `x.js` to `x.ts` with `git mv` first, then rewrite the contents, so history is kept.
3. **Behavior parity is the default.** Routes, methods, status codes, messages and the JSON envelope stay the same. Every intended difference is listed in §9 (Contract changes). Sonnet must not fix anything in §10 (Pre-existing issues) unless that item says **FORCED** or **APPLY**.
4. **No `any`.** `@typescript-eslint/no-explicit-any` is an error. Use `unknown` and narrow it. A type assertion (`as X`) is allowed only with a one-line `//` comment explaining why. The sanctioned cases are listed in §6.
5. **Do not guess Prisma names.** Tasks marked `[POST-SCHEMA]` use the real generated client, and the Name Map (§4.0) is filled in at the gate. The code sketches in this plan use the *recommended* names from §4. Where the Name Map differs, the Name Map wins.
6. **Every task ends with `npm run typecheck && npm run lint` clean, plus that task's own behavior checks.** From Phase 1 on, also run `npm run format:check` on the files the task touched.

---

## 1. Inventory

LOC counts newlines, as reported by `wc -l`. Files with no trailing newline count as one line short.

| File | LOC | Role | Mongo/Mongoose-specific constructs |
|---|---|---|---|
| `src/index.js` | 17 | Entry point. Loads dotenv, then `connectDB().then(app.listen)` | Startup is gated on the Mongo connection. `dotenv.config()` runs *after* the hoisted imports (see P19). |
| `src/app.js` | 54 | Express app: cors, json/urlencoded (16kb), static `public`, cookieParser, 9 routers, JSON error handler | None |
| `src/constants.js` | 1 | `DB_NAME = "videotube"` | Mongo database name |
| `src/db/index.js` | 14 | `connectDB` | `mongoose.connect(uri/DB_NAME)`, `process.exit(1)` on failure |
| `src/utils/ApiError.js` | 23 | Error class: statusCode, data:null, message, success:false, errors | None |
| `src/utils/ApiResponse.js` | 9 | Envelope: statusCode, data, message, success | None |
| `src/utils/asyncHandler.js` | 30 | Wraps a promise and calls `next(err)` | None |
| `src/utils/cloudinary.js` | 29 | `uploadOnCloudinary(path)`: uploads, unlinks the temp file, returns null on failure | None |
| `src/middlewares/auth.middleware.js` | 29 | `verifyJWT`: cookie or Bearer token, then `jwt.verify`, then user lookup | `User.findById(...).select("-password -refreshToken")` |
| `src/middlewares/multer.middleware.js` | 31 | Disk storage in `./public/temp`, keeps the original filename | None |
| `src/models/user.model.js` | 90 | User schema | `unique`, `index`, `lowercase`/`trim` setters (the email setter is misspelled `lowecase`), `watchHistory: ObjectId[]`, **`pre("save")` bcrypt hook**, **methods** `isPasswordCorrect`, `generateAccessToken`, `generateRefreshToken`, `timestamps` |
| `src/models/video.model.js` | 46 | Video schema | `duration: Number`, defaults (`views` 0, `isPublished` true), `owner` ref, **`mongoose-aggregate-paginate-v2` plugin**, timestamps |
| `src/models/comment.model.js` | 26 | Comment schema | refs to `video` and `owner`, **aggregate-paginate plugin**, timestamps |
| `src/models/like.model.js` | 23 | Like schema | 3 optional target refs (`video`, `comment`, `tweet`) plus `likedBy`, timestamps |
| `src/models/playlist.model.js` | 25 | Playlist schema | **`videos: ObjectId[]`** (ordered array), `owner`, timestamps |
| `src/models/subscription.model.js` | 15 | Subscription schema | `subscriber`, `channel` (both refs to User), timestamps |
| `src/models/tweet.model.js` | 14 | Tweet schema | `owner`, timestamps |
| `src/controllers/healthcheck.controller.js` | 25 | `healthcheck` | `mongoose.connection.readyState === 1` |
| `src/controllers/user.controller.js` | 472 | 11 handlers plus the `generateAccessAndRefereshTokens` helper | `findOne({$or})`, `create`, `findById().select()`, `save({validateBeforeSave:false})`, `findByIdAndUpdate({$set}/{$unset}, {new:true}).select("-password")`, instance methods, **2 aggregations** (channel profile, watch history), `new mongoose.Types.ObjectId` (**mongoose is never imported**, see P2) |
| `src/controllers/tweet.controller.js` | 90 | 4 handlers plus `getOwnedTweet` | `isValidObjectId`, `findById`, `ObjectId.equals`, `create`, `find().sort().populate()`, `doc.save()`, `findByIdAndDelete` |
| `src/controllers/subscription.controller.js` | 130 | 3 handlers | `isValidObjectId`, `ObjectId.equals(string)`, `User.exists`, `findOneAndDelete`, `create`, **2 aggregations** |
| `src/controllers/comment.controller.js` | 188 | 4 handlers | `Types.ObjectId.isValid`, **aggregate + `aggregatePaginate`**, `findById`, `.equals`, `save`, `findByIdAndDelete` |
| `src/controllers/like.controller.js` | 167 | 4 handlers plus `toggleLike` and the `targetConfig` lookup table | `isValidObjectId`, `model.findById`, `findOneAndDelete` with a computed key, `create`, **1 aggregation** (`$replaceRoot`) |
| `src/controllers/video.controller.js` | 250 | 6 handlers plus `removeTempFiles` and `getOwnedVideo` | `isValidObjectId`, **aggregate + `aggregatePaginate`** with `$regex`, `create`, `findByIdAndUpdate({$inc})` plus `.populate`, `{$set}`, `findByIdAndDelete`, `save` |
| `src/controllers/playlist.controller.js` | 324 | 7 handlers plus `helper` (ownership guard) | `isValidObjectId`, **2 aggregations** (`$arrayElemAt`, a `$lookup` sub-pipeline with `$expr`/`$in`), `$addToSet`, `$pull`, `$set`, `findByIdAndDelete` |
| `src/controllers/dashboard.controller.js` | 104 | 2 handlers | `countDocuments` ×2, **2 aggregations** (`$group`/`$sum`, a `$lookup` join count), `find().sort()` |
| `src/routes/user.routes.js` | 75 | 11 routes, multer `fields`/`single`, `verifyJWT` applied per route | None |
| `src/routes/video.routes.js` | 41 | 6 routes, `router.use(verifyJWT)`, multer | None |
| `src/routes/playlist.routes.js` | 29 | 7 routes | None |
| `src/routes/subscription.routes.js` | 18 | 3 routes | None |
| `src/routes/like.routes.js` | 17 | 4 routes | None |
| `src/routes/tweet.routes.js` | 16 | 4 routes | None |
| `src/routes/comment.routes.js` | 16 | 4 routes | None |
| `src/routes/dashboard.routes.js` | 14 | 2 routes | None |
| `src/routes/healthcheck.routes.js` | 7 | 1 route (**no auth**) | None |

Also read during planning:
- `learnings.md` (about 500 lines of the author's notes)
- `diagrams/schema/vid-tube-schema-eraser.txt` and the matching `.png`. These hold the same 7 collections as the models, plus a commented-out `follows` idea.
- `package.json`, `.prettierrc`, `.prettierignore`, `.gitignore`, `.env.sample`

### 1.1 The 17 Mongo query sites that need more than a one-to-one translation

These are the 11 `.aggregate()` calls, 2 `aggregatePaginate`, 2 `populate` and 2 `countDocuments`. §5.4 gives a strategy for each.

| # | File:line | Function | Construct |
|---|---|---|---|
| A1 | `user.controller.js:341` | `getUserChannelProfile` | `User.aggregate`: 2×`$lookup` subscriptions, `$size`, `$in` → isSubscribed |
| A2 | `user.controller.js:407` | `getWatchHistory` | `User.aggregate`: `$lookup` videos with a nested `$lookup` owner, `$first` |
| A3 | `subscription.controller.js:48` | `getUserChannelSubscribers` | `$match`, `$sort`, `$lookup` users, `$unwind`, `$project` |
| A4 | `subscription.controller.js:92` | `getSubscribedChannels` | Same as A3, mirrored |
| A5 | `comment.controller.js:59` | `getVideoComments` | `Comment.aggregate` (`$lookup` owner, `$unwind`, `$project`) |
| A6 | `comment.controller.js:66` | `getVideoComments` | `Comment.aggregatePaginate` |
| A7 | `like.controller.js:154` | `getLikedVideos` | `$match {video:{$exists}}`, `$lookup`, `$unwind`, `$match isPublished`, nested `$lookup`, `$replaceRoot`, `$project` |
| A8 | `video.controller.js:67` | `getAllVideos` | `Video.aggregate` (`$match` with `$regex`/`$or`, dynamic `$sort`, `$lookup`, `$unwind`, `$project`) |
| A9 | `video.controller.js:96` | `getAllVideos` | `Video.aggregatePaginate` |
| A10 | `video.controller.js:164` | `getVideoById` | `findByIdAndUpdate({$inc}).populate("owner", ...)` |
| A11 | `tweet.controller.js:51` | `getUserTweets` | `find().sort().populate("owner", ...)` |
| A12 | `playlist.controller.js:113` | `getUserPlaylists` | `$size`, `$arrayElemAt`, `$lookup` first video, `$unwind` with preserveNull, `$project` thumbnail |
| A13 | `playlist.controller.js:203` | `getPlaylistById` | `$lookup` with `let`/sub-pipeline `$expr` `$in` and `isPublished`, nested owner `$lookup`, `$size` |
| A14 | `dashboard.controller.js:14` | `getChannelStats` | `Video.countDocuments` |
| A15 | `dashboard.controller.js:70` | `getChannelStats` | `Subscription.countDocuments` |
| A16 | `dashboard.controller.js:73` | `getChannelStats` | `Video.aggregate` `$group` `$sum: "$views"` |
| A17 | `dashboard.controller.js:74` | `getChannelStats` | `Like.aggregate` `$lookup` video, `$match video.owner`, `$group` count |

---

## 2. Target tooling decisions

| Decision | Choice | Why |
|---|---|---|
| Node | `"engines": { "node": ">=24" }`. Local is v26.10 | Prisma 7 requires `^20.19 \|\| ^22.12 \|\| >=24`. 24 is the older active LTS, which is the boring floor. |
| TypeScript | **`typescript@5.9.3` (exact pin)** | npm `latest` is 7.0.2, the native Go compiler. `typescript-eslint@8.74` supports only `<6.1.0`, and Prisma 7 recommends 5.9.x. Pinning 5.9 avoids a tooling cliff. ⚠ version-sensitive. |
| Module system | `"type": "module"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"` | Matches the existing ESM project. tsc emits `.js` that Node runs directly. |
| Import specifiers | Always write `./x.js` in `.ts` files, even though the file on disk is `x.ts` | NodeNext rule. tsx resolves `.js` to `.ts` in dev, and tsc output keeps working. Never write `.ts` in an import specifier. |
| Dev runner | **`tsx watch src/index.ts`** (`tsx@^4.23.15`) | The standard choice. Handles ESM, `.js`→`.ts` resolution, and mixed `.js`/`.ts` during the transition. Replaces nodemon. |
| Build/start | `tsc -p tsconfig.build.json` → `dist/`, then `node dist/index.js` | Plain tsc, no bundler. |
| Env | Hand-written typed module `src/utils/env.ts` (`import dotenv` + `required()`/`optional()`) | 10 variables do not justify a schema library. It loads dotenv once, before anything reads env, which removes the import-order trap (P19). |
| Prisma | **`prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1` (exact pins)** | ⚠ npm's `latest` tag for `prisma` currently points at `8.0.0-rc.36`. Never run `npx prisma@latest` or install unpinned. v7 requires the `prisma-client` generator with an explicit `output`, a driver adapter, `prisma.config.ts` for the datasource URL, and an explicit `prisma generate` (migrate no longer runs it). |
| Generator output | `src/generated/prisma` (gitignored; import from `../generated/prisma/client.js`) | Inside `rootDir`, so tsc compiles it into `dist/generated` and runtime imports resolve with no path mapping. |
| ESLint | `eslint@^10.16.0`, `@eslint/js@^10.0.1`, `typescript-eslint@^8.74.0`, `eslint-config-prettier@^10.1.9`. Flat config using `recommendedTypeChecked` | Type-aware rules catch floating promises and `any` leaks, which are the bug classes recorded in `learnings.md`. Prettier owns formatting. |
| Prettier | Keep `prettier@^3.9.10`. Rewrite `.prettierrc` as valid JSON and fix the `trailingComa` typo (P15) | Minimal. The new `.prettierrc` keeps today's effective output. |
| Tests | `node:test` through `tsx --test`, for the pure `paginate` helper only. Smoke script for parity. | Zero new test dependencies. A vitest/supertest suite is deferred (§8.3). |

### 2.1 Exact package changes

```bash
# runtime
npm i @prisma/client@7.10.1 @prisma/adapter-pg@7.10.1
# dev
npm i -D typescript@5.9.3 tsx@^4.23.15 prisma@7.10.1 \
  @types/node@^24 @types/express@^5.0.6 @types/multer@^2.3.0 @types/jsonwebtoken@^9.0.10 \
  @types/bcrypt@^6.0.0 @types/cookie-parser@^1.4.10 @types/cors@^2.8.19 \
  eslint@^10.16.0 @eslint/js@^10.0.1 typescript-eslint@^8.74.0 eslint-config-prettier@^10.1.9
npm rm nodemon
# Phase 4 (T4.1), not before:
npm rm mongoose mongoose-aggregate-paginate-v2 express-fileupload
```

Kept as they are: `bcrypt`, `cloudinary`, `cookie-parser`, `cors`, `dotenv`, `express`, `jsonwebtoken`, `multer`, `prettier`.

### 2.2 `package.json` scripts (final)

```json
"scripts": {
  "dev": "tsx watch src/index.ts",
  "build": "tsc -p tsconfig.build.json",
  "start": "node dist/index.js",
  "typecheck": "tsc --noEmit",
  "lint": "eslint .",
  "format": "prettier --write \"src/**/*.ts\" \"scripts/**/*.ts\" \"tests/**/*.ts\"",
  "format:check": "prettier --check \"src/**/*.ts\" \"scripts/**/*.ts\" \"tests/**/*.ts\"",
  "test": "tsx --test tests/*.test.ts",
  "smoke": "tsx scripts/smoke.ts",
  "db:generate": "prisma generate",
  "db:migrate": "prisma migrate dev",
  "db:deploy": "prisma migrate deploy",
  "db:studio": "prisma studio"
}
```

Also set `"main": "dist/index.js"` and the engines field from §2.

### 2.3 `tsconfig.json` (typecheck: src, scripts, tests)

```jsonc
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "isolatedModules": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "sourceMap": true,
    "noEmit": true,
    "allowJs": true,          // TRANSITION ONLY: removed in T4.1
    "checkJs": false          // TRANSITION ONLY: removed in T4.1
  },
  "include": ["src", "scripts", "tests"]
}
```

`tsconfig.build.json`:

```jsonc
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "rootDir": "src", "outDir": "dist" },
  "include": ["src"]
}
```

Notes:
- `verbatimModuleSyntax` and `exactOptionalPropertyTypes` are deliberately off. Prisma's generated client and the Express typings are not validated against them. Use `@typescript-eslint/consistent-type-imports` instead.
- `allowJs` lets `.ts` routes import still-JS controllers during the transition, while `tsc --noEmit` stays clean.

### 2.4 `eslint.config.js`

```js
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default defineConfig(
  { ignores: ["dist/**", "node_modules/**", "src/generated/**", "src/**/*.js", "eslint.config.js", "prisma.config.ts"] }, // drop "src/**/*.js" in T4.1
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  prettier,
);
```

### 2.5 `prisma.config.ts` (repo root, created in Phase 0; harmless before the schema exists)

```ts
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: env("DATABASE_URL") },
});
```

### 2.6 Generator and datasource requirements for the schema step

These are requirements on the file, not a proposed schema. The models are entirely the owner's design.

| Setting | Required value | Why |
|---|---|---|
| generator `provider` | `"prisma-client"` | v7 generator. `prisma-client-js` is deprecated. |
| generator `output` | `"../src/generated/prisma"` | Matches the import paths in this plan. |
| generator `moduleFormat` | `"esm"` | Project is ESM. |
| generator `importFileExtension` | `"js"` | Generated imports must work under both tsc and Node. If `tsx` reports `Cannot find module './internal/class.js'`, see Risk R7. |
| generator `runtime` | `"nodejs"` | |
| datasource `provider` | `"postgresql"` | |
| datasource `url` | **absent** (it lives in `prisma.config.ts`) | Deprecated in the v7 schema. |

### 2.7 `.gitignore` and `.prettierignore` additions

- `.gitignore`: `dist/`, `src/generated/`, `public/temp/*`, `!public/temp/.gitkeep`. Also fix the existing `./dist` entry, which is not a valid pattern; it becomes `dist/`.
- `.prettierignore`: add `dist`, `src/generated`, `prisma/migrations`.

---

## 3. Conventions (TypeScript)

### 3.1 Request typing helpers (`src/utils/asyncHandler.ts`)

`@types/express-serve-static-core@5.1.x` types `req.params` values as `string | string[]`. Every handler that reads params must therefore declare them.

```ts
import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Route params, e.g. Params<"videoId" | "playlistId">. Every declared key is a string. */
export type Params<K extends string = never> = Record<K, string>;
/** Untrusted JSON / form body. Values are unknown until narrowed with typeof. */
export type Body<K extends string = never> = Partial<Record<K, unknown>>;
/** Untrusted query string. Values are unknown until narrowed. */
export type Query<K extends string = never> = Partial<Record<K, unknown>>;

export const asyncHandler = <P = Params, ReqBody = Body, ReqQuery = Query>(
  requestHandler: (
    req: Request<P, unknown, ReqBody, ReqQuery>,
    res: Response,
    next: NextFunction,
  ) => Promise<unknown>,
): RequestHandler<P, unknown, ReqBody, ReqQuery> => {
  return (req, res, next) => {
    Promise.resolve(requestHandler(req, res, next)).catch((err: unknown) => next(err));
  };
};
```

Keep the original explanatory block comment from `asyncHandler.js` above the function.

### 3.2 `req.user`

- `src/types/auth.ts` exports `AuthUser`, plus the JWT payload types:
  - `AccessTokenPayload { _id: Id; email: string; username: string; fullName: string }`
  - `RefreshTokenPayload { _id: Id }`

  The `_id` claim name is kept for parity.
- Before the gate, `AuthUser` is `unknown`. In T2.2 it becomes `export type { AuthUser } from "../models/user.model.js"`, where it is `Prisma.UserGetPayload<{ omit: typeof userPublicOmit }>`.
- `src/types/express.d.ts`:

  ```ts
  import type { AuthUser } from "./auth.js";
  declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's own augmentation point (same one @types/multer uses)
    namespace Express { interface Request { user?: AuthUser } }
  }
  export {};
  ```

- Controllers never write `req.user!`. They call `getAuthUser(req)`, exported from `auth.middleware.ts`. It throws `ApiError(401, "Unauthorized request")` when `req.user` is missing, which cannot happen behind `verifyJWT`.

  ```ts
  export const getAuthUser = (req: { user?: AuthUser | undefined }): AuthUser => {
    if (!req.user) throw new ApiError(401, "Unauthorized request");
    return req.user;
  };
  ```

### 3.3 `req.files` and `req.file`

`@types/multer` already augments `Express.Request` (`file?: Multer.File`, `files?: {[field]: File[]} | File[]`). Add one helper to `multer.middleware.ts`:

```ts
export const getFieldFilePath = (files: Express.Request["files"], field: string): string | undefined =>
  files && !Array.isArray(files) ? files[field]?.[0]?.path : undefined;
```

Usage: `getFieldFilePath(req.files, "avatar")`. For single-file routes use `req.file?.path` directly.

### 3.4 `ApiError` and `ApiResponse`

`ApiResponse<T>`. Declare the fields explicitly, in this order, because JSON key order follows assignment order:

```ts
export class ApiResponse<T> {
  readonly statusCode: number;
  readonly data: T;
  readonly message: string;
  readonly success: boolean;
  constructor(statusCode: number, data: T, message = "Success") {
    this.statusCode = statusCode; this.data = data; this.message = message; this.success = statusCode < 400;
  }
}
```

`ApiError`:

```ts
export class ApiError extends Error {
  readonly statusCode: number;
  readonly data: null = null;
  readonly success = false as const;
  readonly errors: unknown[];
  constructor(statusCode: number, message = "Something went wrong", errors: unknown[] = [], stack = "") { … same body … }
}
```

- `this.message = message` stays, as in the original.
- Use `Error.captureStackTrace(this, this.constructor)` as in the original. It is typed in `@types/node`.

**If the owner answers Q2 with "keep `_id`"**, `ApiResponse`'s constructor also sets `this.data = renameIdKeys(data)`. That is a deep copy which renames the key `id` to `_id` in plain objects and arrays, leaving `Date` and other non-plain objects untouched. It is defined in the same file and needs an `as T` cast with a justification comment. Otherwise it does not exist.

### 3.5 IDs (`src/utils/id.ts`, T2.1)

```ts
export type Id = string;                     // number if Q1 = autoincrement
export const isValidId = (v: unknown): v is Id => …;   // per-strategy check, see table
export const parseId = (raw: unknown, message: string): Id => {
  if (!isValidId(raw)) throw new ApiError(400, message);
  return raw;                               // or Number(raw) for autoincrement
};
```

| Q1 answer | `isValidId` | Notes |
|---|---|---|
| UUID (recommended, any version, `@db.Uuid`) | `typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)` | |
| cuid / cuid2 | `/^c[a-z0-9]{24}$/` / `/^[a-z][a-z0-9]{23}$/` | Text column |
| autoincrement Int | string `/^[1-9]\d{0,9}$/` and `Number(v) <= 2147483647` | `Id = number`; `parseId` returns `Number(raw)` |

**Hard rule:** every ID that comes from params, query or a JWT goes through `parseId` (or `isValidId`) before it reaches Prisma. A malformed value sent to a `uuid` column raises Postgres error `22P02`, which would surface as a 500 instead of the original 400.

Every original `isValidObjectId` and `Types.ObjectId.isValid` call becomes `parseId(value, "<the exact original message>")`. Mongoose's `ObjectId.equals` becomes `===` on `Id` values.

### 3.6 Controller and route style: copy-paste reference

**Controller:** `src/controllers/tweet.controller.ts` (excerpt, POST-SCHEMA, recommended names):

```ts
import { prisma } from "../db/index.js";
import { getAuthUser } from "../middlewares/auth.middleware.js";
import { ownerWithNameSelect } from "../models/user.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler, type Body, type Params } from "../utils/asyncHandler.js";
import { parseId, type Id } from "../utils/id.js";

// returns the tweet if the logged-in user owns it, otherwise throws 400 / 404 / 403
async function getOwnedTweet(tweetId: unknown, userId: Id) {
  const id = parseId(tweetId, "Invalid tweet ID");
  const tweet = await prisma.tweet.findUnique({ where: { id } });
  if (tweet === null) {
    throw new ApiError(404, "Tweet not found");
  }
  if (tweet.ownerId !== userId) {
    throw new ApiError(403, "You can't modify this tweet");
  }
  return tweet;
}

const updateTweet = asyncHandler<Params<"tweetId">, Body<"content">>(async (req, res) => {
  const user = getAuthUser(req);
  const { tweetId } = req.params;
  const { content } = req.body;

  if (typeof content !== "string" || !content.trim()) {
    throw new ApiError(400, "Tweet content is required");
  }

  const tweet = await getOwnedTweet(tweetId, user.id);
  const updated = await prisma.tweet.update({
    where: { id: tweet.id },
    data: { content: content.trim() },
  });

  return res.status(200).json(new ApiResponse(200, updated, "Tweet updated successfully"));
});
```

Rules shown by this example:
- Validation order and messages are identical to the JS.
- Body fields are `unknown` and narrowed with `typeof`.
- The auth user comes from `getAuthUser`.
- IDs go through `parseId`.
- Prisma is called directly from the controller. Shared selects and helpers come from `models/`.
- Each file ends with the same named `export { … }` block as the original.

**Route file:** `src/routes/tweet.routes.ts` (identical logic; only extensions and types change):

```ts
import { Router } from "express";
import { createTweet, deleteTweet, getUserTweets, updateTweet } from "../controllers/tweet.controller.js";
import { verifyJWT } from "../middlewares/auth.middleware.js";

const router = Router();
router.use(verifyJWT); // Apply verifyJWT middleware to all routes in this file

router.route("/").post(createTweet);
router.route("/user/:userId").get(getUserTweets);
router.route("/:tweetId").patch(updateTweet).delete(deleteTweet);

export default router;
```

Keep every explanatory comment block in the route and middleware files. Those files are the author's learning notes.

### 3.7 Mongoose → Prisma translation rules

| Mongoose | Prisma | Notes |
|---|---|---|
| `Model.findById(id)` | `prisma.x.findUnique({ where: { id } })` | Returns `null`, as before |
| `Model.exists({_id})` | `prisma.x.count({ where: { id } })` and test `> 0` | |
| `.select("-password -refreshToken")` | `omit: userPublicOmit` | |
| `.select("-password")` | `omit: userPasswordOmit` | Parity; see O1 |
| `findByIdAndUpdate(id, {$set: f}, {new:true})` | `prisma.x.update({ where:{id}, data: f })` | The record was already verified to exist |
| `{$unset: {refreshToken: 1}}` | `data: { refreshToken: null }` | |
| `{$inc: {views: 1}}` | `data: { views: { increment: 1 } }` | |
| `doc.x = …; await doc.save()` | `prisma.x.update(...)`, and respond with the **returned** row | |
| `findOneAndDelete(filter)` then null check (toggle) | `deleteMany({ where })` then `count > 0` | |
| `findByIdAndDelete(id)` | `prisma.x.delete({ where: { id } })` | Existence already checked |
| `.populate("owner", "username fullName avatar")` | `include: { owner: { select: ownerWithNameSelect } }` | |
| **`{$or: [{email}, {username}]}` where a value may be `undefined`** | Build `OR` **only from defined values**: `OR: [email !== undefined && {email}, username !== undefined && {username}].filter(...)` | ⚠ Mongo serialized `undefined` as `null`, which matched nothing. Prisma treats `undefined` as "no filter", which matches **every** row. A literal port would let login match an arbitrary user. This rule keeps the old semantics; it is not a fix. If both are undefined, the original matched nothing, so return `null` without querying. |
| Mongoose `lowercase`/`trim` setters (applied on create, update **and** `find` filters) | Explicit `normalizeUsername` (trim + lowercase), plus trim for `email` and `fullName`, in `user.model.ts` | Aggregation `$match` does **not** run setters. `getUserChannelProfile` therefore uses `username.toLowerCase()` only, without trim. |
| timestamps | `createdAt @default(now())`, `updatedAt @updatedAt` (schema) | |

### 3.8 Sanctioned type assertions (the only ones allowed)

1. `jwt.sign(..., { expiresIn: env.ACCESS_TOKEN_EXPIRY as SignOptions["expiresIn"] })`, and the same for the refresh token. The env value is the `ms` string the original passed through unchanged.
2. The Prisma `orderBy` object built from the whitelisted `sortField` in `getAllVideos`: `{ [sortField]: dir } as Prisma.VideoOrderByWithRelationInput`.
3. The app error handler narrows `unknown` to `{ statusCode?: unknown; status?: unknown; message?: unknown; errors?: unknown }`.
4. `renameIdKeys`, only if Q2 is "keep `_id`".

Anything else needs a note in the task's PR description.

---

## 4. Schema contract (for the owner's Prisma design)

**H** = hard requirement (the code depends on it). **O** = the owner's choice. **R** = recommended.

The code sketches assume the **recommended names** in the "Name" column. At the gate the real names go into the Name Map (§4.0), and the code uses those.

### 4.0 Name Map (filled in by Sonnet in task G.2; do not edit before the gate)

| Concept | Recommended | Actual (from generated client) |
|---|---|---|
| user ↔ subscriptions where user is the channel | `User.subscribers` |as recommended |
| user ↔ subscriptions where user is the subscriber | `User.subscriptions` |as recommended |
| video owner FK / relation | `Video.ownerId` / `Video.owner` |as recommended |
| playlist membership model | `PlaylistVideo` (`playlistId`, `videoId`, `addedAt`) |as recommended |
| playlist ↔ membership relation | `Playlist.entries` |as recommended |
| watch history model | `WatchHistoryEntry` (`userId`, `videoId`, `watchedAt`) |as recommended |
| user ↔ watch history relation | `User.watchHistory` |as recommended |
| like FKs | `Like.videoId?`, `commentId?`, `tweetId?`, `likedById` |as recommended |
| comment FKs | `Comment.videoId`, `Comment.ownerId` |as recommended |
| tweet / playlist owner FK | `Tweet.ownerId`, `Playlist.ownerId` |as recommended |
| subscription FKs | `Subscription.subscriberId`, `Subscription.channelId` |as recommended |
| composite unique input names | e.g. `playlistId_videoId` |as recommended |
| ID type | `String @db.Uuid` |as recommended |

### 4.1 All models

| Requirement | Kind |
|---|---|
| Every entity below has a single-column primary key named `id`. Its type is the Q1 decision. | H (name) / O (type) |
| No `BigInt` or `Decimal` on any field that is returned in JSON (ids, `views`, `duration`). `JSON.stringify` throws on BigInt. | H |
| The 7 main entities have `createdAt DateTime @default(now())` and `updatedAt DateTime @updatedAt`. Both are returned in responses, and `createdAt` is used for sorting. | H |
| Table and column naming (`@@map`/`@map`, snake_case) | O |
| Database-level `CHECK` constraints added through migration SQL | O |

### 4.2 User

| Field | Type | Kind | Evidence in code |
|---|---|---|---|
| `username` | String, **unique** | H | Register 409 check; `findUnique` in channel profile; login. The app stores it trimmed and lowercased. |
| `email` | String, **unique** | H | Register 409 check; login. Stored trimmed, **not** lowercased (parity; see O2). |
| `fullName` | String | H | The original `index: true` is unused by any query, so an index is O. |
| `avatar` | String, required | H | Register always sets it |
| `coverImage` | `String?` or `String @default("")` | O | Code always writes a string (`""` when absent) |
| `password` | String (bcrypt hash) | H | |
| `refreshToken` | **`String?`** | H | Logout sets it to `null` |
| relations | videos, tweets, comments, likes, playlists; **two named relations** to Subscription (as channel, as subscriber); watch history | H | |

### 4.3 Video

| Field | Type | Kind |
|---|---|---|
| `videoFile`, `thumbnail`, `title`, `description` | String, required (consider `@db.Text` for description) | H / O for Text |
| `duration` | **Float** | H. Cloudinary returns fractional seconds, and the code falls back to `?? 0`. |
| `views` | **Int @default(0)** | H |
| `isPublished` | Boolean @default(true) | H |
| `ownerId` → User, **required** | | H. The code always sets it, and list queries assumed an owner exists. |
| Index `(ownerId, createdAt)` | | R: dashboard, `getAllVideos?userId=` |
| Index `(isPublished, createdAt)` | | R: default listing |

### 4.4 Comment

| Field | Kind |
|---|---|
| `content` String | H |
| `videoId` → Video, required | H. Always set. Mongo allowed null, but the code never relied on that. |
| `ownerId` → User, required | H |
| Index `(videoId, createdAt)` | R: paginated listing |

### 4.5 Like

| Field | Kind |
|---|---|
| `likedById` → User, required | H |
| Three **nullable** FKs: `videoId` → Video, `commentId` → Comment, `tweetId` → Tweet | **H if the owner keeps the 3-FK design (R).** If instead the owner chooses a polymorphic `targetType` enum plus `targetId`, tell us before the gate: `like.model.ts`, `getLikedVideos` and the dashboard likes count would change, and FK integrity would be lost. |
| Unique `(likedById, videoId)`, `(likedById, commentId)`, `(likedById, tweetId)` | R. Postgres treats NULLs as distinct, so these work as per-target uniqueness. They prevent duplicate likes under races. |
| `CHECK (num_nonnulls(video_id, comment_id, tweet_id) = 1)` | O |
| Index on `videoId` | R: dashboard count, liked videos |

### 4.6 Subscription

| Field | Kind |
|---|---|
| `subscriberId` → User, `channelId` → User, both required, through two **named** relations | H |
| `createdAt` | H. Returned as `subscribedAt` and used for sorting. |
| Unique `(subscriberId, channelId)` | R. Mongo had none, so duplicates were possible. |
| Indexes `(channelId, createdAt)`, `(subscriberId, createdAt)` | R |

### 4.7 Tweet

`content` String (H). `ownerId` → User, required (H). Index `(ownerId, createdAt)` (R).

### 4.8 Playlist and playlist membership

| Requirement | Kind |
|---|---|
| Playlist `name`, `description` String, required; `ownerId` → User, required | H |
| **Explicit join model** (recommended `PlaylistVideo`) with `playlistId`, `videoId`, an ordering column (`addedAt DateTime @default(now())`), and primary key or unique `(playlistId, videoId)` | **H.** `$addToSet` means no duplicates. `getUserPlaylists` uses the *first video added* as the cover thumbnail, and mutation responses return `videos` in insertion order. An implicit m:n relation cannot express order. Choosing it would turn this into contract change C13b, so decide before the gate. |
| Index on `PlaylistVideo.videoId` | R |
| Playlist index `(ownerId, createdAt)` | R |

### 4.9 Watch history

| Requirement | Kind |
|---|---|
| A user ↔ video many-to-many relation exists, because `GET /users/history` reads it | H |
| Explicit join (recommended `WatchHistoryEntry`: `userId`, `videoId`, `watchedAt @default(now())`, primary key `(userId, videoId)`) | R. Gives a defined order. Implicit m:n is acceptable: the code then orders by video `createdAt`. |
| Nothing in the current code **writes** to watch history (P3) | No requirement implied |

### 4.10 Referential actions (delete behavior)

The API deletes videos, comments, tweets and playlists, and never deletes users.

| FK | Requirement |
|---|---|
| Comment.video, Like.video, PlaylistVideo.video, WatchHistoryEntry.video | **H: `DELETE /videos/:id` must not fail on FK violations.** R: `onDelete: Cascade`. |
| Like.comment, Like.tweet | **H: deleting a comment or tweet must not fail.** R: Cascade. |
| PlaylistVideo.playlist | **H: deleting a playlist must not fail.** R: Cascade. |
| All FKs to User | O (users are never deleted). R: Cascade for consistency. |

Cascades produce the observable changes listed in C8.

---

## 5. Mongoose → Prisma translation guide

### 5.1 What `models/*.model.ts` becomes (one approach, used everywhere)

**Thin typed domain modules.** They contain no classes, no Prisma client extensions, and no repository wrappers around simple queries. Each `models/<entity>.model.ts` exports only these:

1. **Reusable `select`/`omit`/`include` shapes**, declared `as const satisfies Prisma.<Model>Select` (or `Omit`/`Include`), plus the payload types derived from them.
2. **Domain functions that replace Mongoose hooks and instance methods.** These are plain functions that take data and are not bound to a document.
3. **Query helpers used by two or more files**, or ones that encode a non-obvious translation.

Controllers import `prisma` from `db/index.ts` and run their own one-off queries.

| File | Exports (exact) |
|---|---|
| `user.model.ts` | `userPublicOmit = { password: true, refreshToken: true }`; `userPasswordOmit = { password: true }`; `ownerBriefSelect = { id, username, avatar }`; `ownerWithNameSelect = { id, username, fullName, avatar }`; `type AuthUser`; `normalizeUsername(s) = s.trim().toLowerCase()`; `normalizeEmail(s) = s.trim()`; `normalizeFullName(s) = s.trim()`; `hashPassword(plain) => bcrypt.hash(plain, 10)` (replaces `pre("save")`); `isPasswordCorrect(plain, hash) => bcrypt.compare(plain, hash)`; `generateAccessToken(u: Pick<User,"id"\|"email"\|"username"\|"fullName">)` (payload `{_id: u.id, email, username, fullName}`); `generateRefreshToken(u: Pick<User,"id">)` (payload `{_id: u.id}`); `findAuthUserById(id) => prisma.user.findUnique({ where:{id}, omit: userPublicOmit })` |
| `video.model.ts` | `videoListSelect` (id, title, description, thumbnail, videoFile, duration, views, isPublished, createdAt, `owner: { select: ownerBriefSelect }`); `videoCardSelect` (same **without** `isPublished`); `videoExists(id): Promise<boolean>` |
| `comment.model.ts` | `commentListSelect = { id, content, createdAt, owner: { select: ownerBriefSelect } }`; `commentExists(id)` |
| `tweet.model.ts` | `tweetOwnerInclude = { owner: { select: ownerWithNameSelect } }`; `tweetExists(id)` |
| `like.model.ts` | `type LikeTarget = "video" \| "comment" \| "tweet"`; `likeTargets: Record<LikeTarget, { exists(id: Id): Promise<boolean>; where(id: Id, userId: Id): Prisma.LikeWhereInput; data(id: Id, userId: Id): Prisma.LikeUncheckedCreateInput }>` (replaces `targetConfig`; computed keys are not needed, so there are no casts) |
| `playlist.model.ts` | `playlistWithVideoIdsInclude = { entries: { orderBy: [{ addedAt: "asc" }, { videoId: "asc" }], select: { videoId: true } } }`; `toPlaylistResponse(p)`, which returns `{ ...scalarsWithoutEntries, videos: p.entries.map(e => e.videoId) }`. This keeps the old `videos: ObjectId[]` field in mutation responses. |
| `subscription.model.ts` | `subscriptionUserSelect = { id, username, fullName, avatar }`, used for both `subscriber` and `channel` |

Every place that hashes a password calls `hashPassword` explicitly. There are exactly two: register and change-password. Hashing is never implicit.

### 5.2 `db/index.ts` (replaces `connectDB`)

```ts
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "../utils/env.js";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
export const prisma = new PrismaClient({ adapter });

const connectDB = async (): Promise<void> => {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    console.log(`PostgreSQL connected !! DB HOST: ${new URL(env.DATABASE_URL).host}`);
  } catch (error) {
    console.log("POSTGRES connection FAILED", error);
    process.exit(1);
  }
};

export const isDatabaseReachable = async (): Promise<boolean> => {
  try { await prisma.$queryRaw`SELECT 1`; return true; } catch { return false; }
};

export const disconnectDB = (): Promise<void> => prisma.$disconnect();
export default connectDB;
```

A module-level singleton is enough: ESM caches the module, and `tsx watch` restarts the whole process, so the `globalThis` trick is not needed.

`index.ts` keeps its shape:

```ts
connectDB().then(() => {
  const server = app.listen(env.PORT, () => console.log(`Server is running at port : ${env.PORT}`));
  …
}).catch(...)
```

It also adds `SIGINT`/`SIGTERM` handlers that call `server.close()` and then `disconnectDB()`. The startup log message is otherwise unchanged.

`healthcheck` throws `ApiError(503, "Database is not connected")` when `!(await isDatabaseReachable())`, and keeps its data shape `{ uptime, timestamp }`.

### 5.3 Pagination helper (`src/utils/paginate.ts`)

This reproduces `mongoose-aggregate-paginate-v2@1.1.5`'s default labels and logic exactly (`lib/mongoose-aggregate-paginate.js:206-259`). Key order follows the plugin's insertion order. **It is not a contract change.**

```ts
export interface PaginatedResult<T> {
  docs: T[]; totalDocs: number; limit: number; page: number; totalPages: number;
  pagingCounter: number; hasPrevPage: boolean; hasNextPage: boolean;
  prevPage: number | null; nextPage: number | null;
}
export const toSkipTake = (page: number, limit: number) => ({ skip: (page - 1) * limit, take: limit });
export function buildPage<T>(docs: T[], totalDocs: number, page: number, limit: number): PaginatedResult<T> {
  const totalPages = Math.ceil(totalDocs / limit) || 1;
  return {
    docs, totalDocs, limit, page, totalPages,
    pagingCounter: (page - 1) * limit + 1,
    hasPrevPage: page > 1, hasNextPage: page < totalPages,
    prevPage: page > 1 ? page - 1 : null,
    nextPage: page < totalPages ? page + 1 : null,
  };
}
```

Call pattern: `const [total, docs] = await prisma.$transaction([prisma.x.count({ where }), prisma.x.findMany({ where, orderBy, ...toSkipTake(page, limit), select })])`.

### 5.4 Replacement strategy for each query site (A1–A17)

Strategy key: **I/S** = include/select, **C** = `_count`, **RF** = relation filter, **AG** = `aggregate`/`count`, **TX** = batched `$transaction`. No call site needs `$queryRaw`; the only raw SQL in the project is the `SELECT 1` health probe.

| # | Strategy | Response shape to keep (data) |
|---|---|---|
| A1 channel profile | I/S + C + filtered relation | `{ id, username, email, fullName, avatar, coverImage, subscribersCount, channelsSubscribedToCount, isSubscribed }` |
| A2 watch history | I/S through the join, mapped | `Video[]` with all scalar video fields plus `owner: { id, fullName, username, avatar }` |
| A3 subscribers | I/S, mapped | `[{ subscribedAt, subscriber: { id, username, fullName, avatar } }]`, newest first |
| A4 subscribed channels | I/S, mapped | `[{ subscribedAt, channel: { id, username, fullName, avatar } }]`, newest first |
| A5+A6 comments page | TX(count + findMany select) + `buildPage` | `PaginatedResult<{ id, content, createdAt, owner: { id, username, avatar } }>` |
| A7 liked videos | RF + I/S, mapped | `[{ id, title, description, thumbnail, videoFile, duration, views, createdAt, owner: { id, username, avatar } }]`, ordered by **like** `createdAt` desc, published only |
| A8+A9 all videos | TX + `buildPage`; `contains` + `mode: "insensitive"` | `PaginatedResult<videoListSelect>` |
| A10 get video | `update` with `increment` + include | All video scalars plus `owner: { id, username, fullName, avatar }` (plus `ownerId`, C4) |
| A11 user tweets | `findMany` + include | `Tweet[]` with `owner: { id, username, fullName, avatar }` (plus `ownerId`) |
| A12 user playlists | I/S + C + nested `take: 1` | `[{ id, name, description, totalVideos, thumbnail?, createdAt, updatedAt }]`. `thumbnail` is **absent** (undefined) for an empty playlist. |
| A13 playlist by id | I/S with a relation filter on entries | `{ id, name, description, videos: VideoCard[], totalVideos, createdAt, updatedAt, owner: { id, username, avatar } }`. `totalVideos` counts **published** videos only. |
| A14 | AG `count` | `totalVideos: number` |
| A15 | AG `count` | `totalSubscribers: number` |
| A16 | AG `aggregate _sum` | `totalViews: number` (`?? 0`) |
| A17 | AG `count` + RF | `totalLikes: number` |

#### Before/after sketches for the non-obvious ones

**A1 `getUserChannelProfile`.**
Before: two `$lookup`s on subscriptions, then `$size`, then `$in: [req.user._id, "$subscribers.subscriber"]`.
After:

```ts
const me = getAuthUser(req);
const channel = await prisma.user.findUnique({
  where: { username: username.toLowerCase() },          // aggregation ran no trim setter
  select: {
    id: true, username: true, email: true, fullName: true, avatar: true, coverImage: true,
    _count: { select: { subscribers: true, subscriptions: true } },
    subscribers: { where: { subscriberId: me.id }, select: { subscriberId: true }, take: 1 },
  },
});
if (!channel) throw new ApiError(404, "channel does not exists");
const { _count, subscribers, ...profile } = channel;
const data = { ...profile, subscribersCount: _count.subscribers,
  channelsSubscribedToCount: _count.subscriptions, isSubscribed: subscribers.length > 0 };
```

**A2 `getWatchHistory`.**
Before: a `$lookup` on the `watchHistory` id array, with a nested owner `$lookup` and `$first`. It always crashed because `mongoose` was not imported (P2).
After, with the explicit join:

```ts
const entries = await prisma.watchHistoryEntry.findMany({
  where: { userId: me.id },
  orderBy: { watchedAt: "asc" },                         // array insertion order
  select: { video: { include: { owner: { select: ownerWithNameSelect } } } },
});
const data = entries.map((e) => e.video);
```

With implicit m:n instead:

```ts
prisma.user.findUnique({ where: { id: me.id }, select: { watchHistory: { orderBy: { createdAt: "asc" }, include: { owner: { select: ownerWithNameSelect } } } } })
```

and respond with `?.watchHistory ?? []`. The original did not filter out unpublished videos, and neither does the port.

**A3/A4 subscribers and subscribed channels.**

```ts
const rows = await prisma.subscription.findMany({
  where: { channelId },                                  // A4: { subscriberId }
  orderBy: { createdAt: "desc" },
  select: { createdAt: true, subscriber: { select: subscriptionUserSelect } },  // A4: channel
});
const data = rows.map((r) => ({ subscribedAt: r.createdAt, subscriber: r.subscriber }));
```

The `$unwind` dropping deleted users can no longer happen, because the FKs are required.

**A5/A6 `getVideoComments`.** Keep the existing page/limit validation verbatim, in the same order: page and limit checks, then the ID check.

```ts
const where = { videoId };
const [totalDocs, docs] = await prisma.$transaction([
  prisma.comment.count({ where }),
  prisma.comment.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...toSkipTake(pageNum, limitNum), select: commentListSelect }),
]);
return res.status(200).json(new ApiResponse(200, buildPage(docs, totalDocs, pageNum, limitNum), "Comments fetched successfully"));
```

**A7 `getLikedVideos`.**
Before: `$match` on likes, `$sort`, `$lookup` video, `$unwind`, `$match` published, `$lookup` owner, `$replaceRoot`, `$project`.
After:

```ts
const likes = await prisma.like.findMany({
  where: { likedById: me.id, video: { is: { isPublished: true } } },   // also excludes videoId = null
  orderBy: { createdAt: "desc" },                                      // like time, as before $replaceRoot
  select: { video: { select: videoCardSelect } },
});
const data = likes.flatMap((l) => (l.video ? [l.video] : []));
```

**A8/A9 `getAllVideos`.** Keep the `pageNum`/`limitNum` parsing exactly as it is, using `parseInt(String(x))` (same coercion as JS). Then:

- `where: Prisma.VideoWhereInput = { isPublished: true }`.
- If `userId !== undefined`: `where.ownerId = parseId(userId, "Invalid user ID")`, and if that equals `me.id`, `delete where.isPublished`.
- If `query` is a non-empty string: `where.OR = [{ title: { contains: text, mode: "insensitive" } }, { description: { contains: text, mode: "insensitive" } }]`. Here `text` is the trimmed query. Drop the regex escaping, but see Risk R5 for the `%`/`_` check.
- Sort: whitelist with a type guard `isSortField(v): v is "createdAt" | "views" | "duration" | "title"`; `orderBy: [{ [sortField]: dir } as Prisma.VideoOrderByWithRelationInput, { id: "asc" }]`. The `id` tie-break is C11.
- Then TX plus `buildPage` as in A5.

**A10 `getVideoById`.**

```ts
const video = await prisma.video.findUnique({ where: { id } });
if (video === null || (!video.isPublished && video.ownerId !== me.id)) throw new ApiError(404, "Video not found");
const updated_video = await prisma.video.update({
  where: { id }, data: { views: { increment: 1 } },
  include: { owner: { select: ownerWithNameSelect } },
});
```

**A12 `getUserPlaylists`.**

```ts
const rows = await prisma.playlist.findMany({
  where: { ownerId: userId }, orderBy: { createdAt: "desc" },
  select: {
    id: true, name: true, description: true, createdAt: true, updatedAt: true,
    _count: { select: { entries: true } },                       // counts every video, published or not (as before)
    entries: { orderBy: [{ addedAt: "asc" }, { videoId: "asc" }], take: 1, select: { video: { select: { thumbnail: true } } } },
  },
});
const data = rows.map(({ _count, entries, ...p }) => ({ ...p, totalVideos: _count.entries, thumbnail: entries[0]?.video.thumbnail }));
```

When `thumbnail` is undefined, `JSON.stringify` drops the key, which matches Mongo's `$project` of a missing path.

**A13 `getPlaylistById`.**

```ts
const p = await prisma.playlist.findUnique({
  where: { id: playlistId },
  select: {
    id: true, name: true, description: true, createdAt: true, updatedAt: true,
    owner: { select: ownerBriefSelect },
    entries: { where: { video: { isPublished: true } }, orderBy: [{ addedAt: "asc" }, { videoId: "asc" }],
               select: { video: { select: videoCardSelect } } },
  },
});
if (!p) throw new ApiError(404, "Playlist not found");
const { entries, ...rest } = p;
const data = { ...rest, videos: entries.map((e) => e.video), totalVideos: entries.length };
```

**Playlist mutations (`$addToSet`, `$pull`, `$set`).** Run each in a `$transaction`:
- add: `prisma.playlistVideo.createMany({ data: [{ playlistId, videoId }], skipDuplicates: true })`
- remove: `prisma.playlistVideo.deleteMany({ where: { playlistId, videoId } })`

Then call `prisma.playlist.update({ where: { id }, data: { updatedAt: new Date() /* Mongo bumped it on every update */ }, include: playlistWithVideoIdsInclude })` and respond with `toPlaylistResponse(result)`.

`createPlaylist` and `updatePlaylist` also use `include: playlistWithVideoIdsInclude` and `toPlaylistResponse`, so `videos: []` / `videos: [ids]` stays in the response.

**A14–A17 `getChannelStats`.**

```ts
const [totalVideos, viewsAgg, totalLikes, totalSubscribers] = await Promise.all([
  prisma.video.count({ where: { ownerId: me.id } }),
  prisma.video.aggregate({ where: { ownerId: me.id }, _sum: { views: true } }),
  prisma.like.count({ where: { video: { is: { ownerId: me.id } } } }),
  prisma.subscription.count({ where: { channelId: me.id } }),
]);
const stats = { totalVideos, totalViews: viewsAgg._sum.views ?? 0, totalLikes, totalSubscribers };
```

**Like toggle (`toggleLike`).**
- Keep the `Object.hasOwn(likeTargets, target)` guard and its message order.
- The `exists` 404 message stays `` `${target} not found` ``.
- Then: `const { count } = await prisma.like.deleteMany({ where: t.where(id, userId) }); if (count === 0) { await prisma.like.create({ data: t.data(id, userId) }); return true } return false`.

**Subscription toggle.**
- Self-check: `me.id === channelId`.
- Existence check: `prisma.user.count`.
- Then `deleteMany` / `create` as in the like toggle.

---

## 6. Environment and config

### 6.1 `src/utils/env.ts`

```ts
import dotenv from "dotenv";
dotenv.config({ path: "./.env", quiet: true });

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};
const optional = (name: string): string | undefined => process.env[name] || undefined;

export const env = {
  PORT: Number(process.env.PORT) || 8000,
  CORS_ORIGIN: optional("CORS_ORIGIN"),
  DATABASE_URL: optional("DATABASE_URL") ?? "",   // T2.1 changes this to required("DATABASE_URL")
  ACCESS_TOKEN_SECRET: required("ACCESS_TOKEN_SECRET"),
  ACCESS_TOKEN_EXPIRY: required("ACCESS_TOKEN_EXPIRY"),
  REFRESH_TOKEN_SECRET: required("REFRESH_TOKEN_SECRET"),
  REFRESH_TOKEN_EXPIRY: required("REFRESH_TOKEN_EXPIRY"),
  CLOUDINARY_CLOUD_NAME: required("CLOUDINARY_CLOUD_NAME"),
  CLOUDINARY_API_KEY: required("CLOUDINARY_API_KEY"),
  CLOUDINARY_API_SECRET: required("CLOUDINARY_API_SECRET"),
} as const;
```

`index.ts` imports `./utils/env.js` **first**. Every module that needs config imports `env` and never reads `process.env` directly. The original read `process.env.X` in `app.js` at import time, before `dotenv.config()` ran (P19).

### 6.2 `.env.sample` (final, T4.2)

```
PORT=8000
CORS_ORIGIN=http://localhost:3000
# PostgreSQL connection string; database name lives here (replaces MONGODB_URI + DB_NAME)
DATABASE_URL=postgresql://videotube:videotube@localhost:5432/videotube?schema=public
ACCESS_TOKEN_SECRET=
ACCESS_TOKEN_EXPIRY=1d
REFRESH_TOKEN_SECRET=
REFRESH_TOKEN_EXPIRY=10d
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

`DB_NAME`: the constant is deleted from `constants.ts`, since nothing reads it once Mongo is gone. Its value `videotube` survives as the database name in the `DATABASE_URL` example and in `docker-compose.yml`. `constants.ts` remains and now holds `COOKIE_OPTIONS` (§7, T1.1).

### 6.3 Local Postgres (`docker-compose.yml`, T4.2; optional for the owner)

```yaml
services:
  db:
    image: postgres:17-alpine   # 18 also works but moved its data dir; 17 keeps /var/lib/postgresql/data
    environment: { POSTGRES_USER: videotube, POSTGRES_PASSWORD: videotube, POSTGRES_DB: videotube }
    ports: ["5432:5432"]
    volumes: [pgdata:/var/lib/postgresql/data]
volumes: { pgdata: {} }
```

`prisma migrate dev` needs to create a shadow database. The docker superuser can; a managed DB user may need `CREATEDB` or a `shadowDatabaseUrl`.

---

## 7. Phased task list

Legend: **[PRE-SCHEMA]** can run now. **[POST-SCHEMA]** requires the gate.

"Std checks" means:
- `npm run typecheck` reports 0 errors
- `npm run lint` reports 0 problems
- `npx prettier --check <touched files>` passes
- `git status` shows no stray files

### Phase 0: Bootstrap and tooling

**T0.1 [PRE-SCHEMA] Import the baseline.**
- Files: copy these from `~/Projects/vid-tube` into the worktree root: `src/**`, `public/.gitkeep`, `diagrams/**`, `learnings.md` (the **working-tree** version, which has 90 uncommitted lines), `package.json`, `package-lock.json`, `.prettierrc`, `.prettierignore`, `.gitignore`, `.env.sample`.
- Never copy `.env` or `node_modules`.
- Keep the existing empty `README.md`.
- Commit with the message `chore: import original JS codebase (baseline for TS/Prisma port)`.
- Acceptance:
  - `git diff --no-index ~/Projects/vid-tube/src src` is empty.
  - `npm ci` succeeds.

**T0.2 [PRE-SCHEMA] Tooling.**
- Files: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.js`, `prisma.config.ts`, `.prettierrc`, `.prettierignore`, `.gitignore`, `public/temp/.gitkeep`.
- Instructions:
  - Apply §2.1–§2.7.
  - Replace the `scripts` block with §2.2. `dev`, `test` and `smoke` won't run until their targets exist; that is fine.
  - Make `.prettierrc` valid JSON: `{"singleQuote": false, "bracketSpacing": true, "tabWidth": 2, "trailingComma": "all", "semi": true}`. `"all"` preserves today's effective behavior, because the misspelled key was ignored.
  - Create `public/temp/.gitkeep` (P4, APPLY).
- Acceptance:
  - `npm i` succeeds.
  - `npx tsc --noEmit` passes. It covers only JS files at this point.
  - `npx eslint .` passes (it has nothing to lint yet).
  - `npx prisma --version` prints 7.10.1.

### Phase 1: Infrastructure ported while still running on Mongo

During Phase 1, JS controllers, JS models and `db/index.js` keep running on MongoDB through `allowJs`. If the owner has a working `.env` with `MONGODB_URI`, `npm run dev` must keep booting after every Phase 1 task. That is the strongest check available for this phase. Without Mongo, Std checks are enough.

**T1.1 [PRE-SCHEMA] Core utils.**
- Files:
  - `git mv`: `src/utils/ApiError.js`, `src/utils/ApiResponse.js`, `src/utils/asyncHandler.js`, `src/constants.js` → `.ts`
  - new: `src/utils/env.ts`, `src/utils/paginate.ts`, `tests/paginate.test.ts`
- Instructions:
  - Write `ApiError`, `ApiResponse` and `asyncHandler` exactly as in §3.1 and §3.4.
  - Implement `renameIdKeys` only if Q2 = keep `_id`.
  - `env.ts` as in §6.1.
  - `paginate.ts` as in §5.3.
  - `constants.ts`: delete `DB_NAME`; add `export const COOKIE_OPTIONS = { httpOnly: true, secure: true } as const satisfies CookieOptions;` (`import type { CookieOptions } from "express"`).
  - JS files that imported `DB_NAME` (`db/index.js`) **keep working**: change `db/index.js` to use the literal `"videotube"` inline, a one-line edit to a file that is deleted in T2.1.
  - `tests/paginate.test.ts` (`node:test` + `assert/strict`) covers:
    - (0 docs, p1, l10): totalPages 1, hasNext false, prevPage null, nextPage null, pagingCounter 1
    - (25, p2, l10): totalPages 3, prev 1, next 3, pagingCounter 11
    - (25, p3, l10): hasNext false
    - (5, p4, l10): beyond the end; hasPrev true, prevPage 3, nextPage null
    - The key order equals `["docs","totalDocs","limit","page","totalPages","pagingCounter","hasPrevPage","hasNextPage","prevPage","nextPage"]`.
- Acceptance:
  - Std checks.
  - `npm test` passes.
  - With Mongo available: `npm run dev` boots, and a request to an unknown ID such as `GET /api/v1/tweets/user/xyz` with a token returns the same JSON error envelope as before.

**T1.2 [PRE-SCHEMA] Upload layer.**
- Files: `git mv` `src/utils/cloudinary.js`, `src/middlewares/multer.middleware.js` → `.ts`.
- Instructions:
  - `uploadOnCloudinary(localFilePath: string | undefined): Promise<UploadApiResponse | null>` (`import type { UploadApiResponse } from "cloudinary"`).
  - Keep the config-inside-the-function, unlink and `console.error` behavior verbatim, using `env.CLOUDINARY_*`.
  - Catch `error: unknown` and log `error instanceof Error ? error.message : error`.
  - Multer: keep the storage exactly as it is, type the callbacks with `_req`/`_file`, and add `getFieldFilePath` (§3.3).
  - Keep the block comments.
- Acceptance:
  - Std checks.
  - With Mongo and Cloudinary: registering a user with an avatar still works, and `public/temp` is empty afterwards.

**T1.3 [PRE-SCHEMA] Auth middleware and Express augmentation.**
- Files:
  - new: `src/types/express.d.ts`, `src/types/auth.ts`
  - `git mv` `src/middlewares/auth.middleware.js` → `.ts`
- Instructions:
  - `types/auth.ts`: `export type AuthUser = unknown;` (temporary; marked `// replaced in T2.2`), plus `AccessTokenPayload` and `RefreshTokenPayload` with `_id: string`.
  - `auth.middleware.ts`:
    - Export `getTokenSubjectId(decoded: string | JwtPayload): string | undefined`, which returns `decoded._id` when `decoded` is an object and `_id` is a string, and `undefined` otherwise.
    - Export `getAuthUser` (§3.2).
    - `verifyJWT` keeps the same structure:
      - the outer `try`
      - token from cookie (`const cookieToken: unknown = req.cookies?.accessToken`, used only if it is a non-empty string), otherwise `req.header("Authorization")?.replace("Bearer ", "")`
      - 401 "Unauthorized request"
      - `jwt.verify(token, env.ACCESS_TOKEN_SECRET)`
      - lookup: **for now** `await User.findById(getTokenSubjectId(decoded)).select("-password -refreshToken")`, still importing the JS model
      - 401 "Invalid Access Token"
      - `req.user = user; next()`
      - `catch (error)` rethrows `new ApiError(401, (error instanceof Error && error.message) || "Invalid access token")`
- Acceptance:
  - Std checks.
  - With Mongo: `GET /api/v1/users/current-user` with no token returns 401 `"Unauthorized request"`; with `Bearer garbage` it returns 401 `"jwt malformed"`; with a valid token it returns 200.

**T1.4 [PRE-SCHEMA] All route files.**
- Files: `git mv` all 9 of `src/routes/*.routes.js` → `.ts`:
  - `user`, `video`, `playlist`, `subscription`, `like`, `tweet`, `comment`, `dashboard`, `healthcheck`
- Also new: `tests/routes.types.ts`, a compile-only type test (no runtime) that:
  - builds a `Router()`
  - registers `.route("/:videoId").patch(upload.single("thumbnail"), h)`, where `h = asyncHandler<Params<"videoId">, Body<"title">>(async (req, res) => res.json(req.params.videoId))`
  - registers `.route("/add/:videoId/:playlistId").patch(h2)` with `Params<"videoId" | "playlistId">`
- Instructions:
  - Same code; only import extensions and the style from §3.6 change.
  - Keep every comment block, including the long request-flow comment in `user.routes`.
  - Keep `export default router`.
  - If `tests/routes.types.ts` fails to compile because of a `ReqQuery` mismatch, change the default `ReqQuery` in `asyncHandler` to `ParsedQs` (`import type { ParsedQs } from "qs"`; `@types/qs` is already present through `@types/express`) and note it in the PR. That is the only allowed deviation.
- Acceptance:
  - Std checks; `tests/routes.types.ts` compiles.
  - With Mongo: every route group answers as before; spot-check one route per group.

**T1.5 [PRE-SCHEMA] `app.ts` and `index.ts`.**
- Files: `git mv` `src/app.js`, `src/index.js` → `.ts`.
- Instructions:
  - `app.ts`:
    - Identical middleware order and options; `cors({ origin: env.CORS_ORIGIN, credentials: true })`.
    - Move the route imports to the top of the file. ESM hoisting makes this behavior-neutral, and `learnings.md` notes it. Keep the original comment explaining that.
    - The error handler is typed `ErrorRequestHandler` with **four** parameters `(err: unknown, _req, res, _next)`.
    - It narrows with sanctioned assertion #3.
    - `statusCode = (number statusCode) || (number status) || 500`
    - Response: `{ statusCode, data: null, message: (string message) || "Internal Server Error", success: false, errors: e.errors || [] }`
    - Keep `export { app }`.
  - `index.ts`:
    - First import: `import { env } from "./utils/env.js"`.
    - Remove `dotenv.config`; the env module does it.
    - Keep `connectDB().then(listen).catch(log "MONGO db connection failed")`. This still uses JS `db/index.js` until T2.1.
    - Log `env.PORT` (P14, APPLY: cosmetic).
- Acceptance:
  - Std checks.
  - With Mongo: `npm run dev` boots, and an invalid JSON body returns 400 with the envelope `{statusCode:400,data:null,message:…,success:false,errors:[]}`.

**T1.6 [PRE-SCHEMA] Verification tooling.**
- Files: new `scripts/smoke.ts`, `scripts/router-harness.ts`.
- Instructions:
  - Build `smoke.ts` to the spec in §8.1.
  - `router-harness.ts`:
    - Usage: `tsx scripts/router-harness.ts <name> [<name>...]`, where `name` is one of `healthcheck users tweets subscriptions videos comments likes playlist dashboard`.
    - Builds an express app with the **same** middleware stack as `app.ts` (copy the lines and the error handler; add a header comment saying "keep in sync with src/app.ts").
    - Dynamically `import()`s only the named routers and mounts them at their `/api/v1/<name>` prefixes.
    - Calls `connectDB()`, then listens on `env.PORT`.
    - It exists so that each POST-SCHEMA task can be verified before every controller is ported. It is deleted in T4.1.
  - Optional but recommended (needs the original app running on Mongo with Cloudinary):
    - Run `npm run smoke -- --record scripts/baseline.json` against `~/Projects/vid-tube` (`npm run dev` there).
    - Commit the baseline.
- Acceptance:
  - Std checks.
  - `npm run smoke -- --help` prints usage.
  - The baseline file exists if Mongo was available.

### ════════ SCHEMA GATE ════════

**G.1 (owner / separate step, not Sonnet).**
- Deliver `prisma/schema.prisma` satisfying §2.6 and §4.
- Run `npm run db:generate`, then `npm run db:migrate -- --name init` against the Postgres in `DATABASE_URL`.
- Commit `prisma/schema.prisma` and `prisma/migrations/**`.

**G.2 [GATE] Sonnet verifies the schema against the contract.** No code changes besides the Name Map.
- Instructions:
  - Run `npx prisma validate`, then `npm run db:generate`.
  - Confirm `src/generated/prisma/client.ts` exists.
  - Walk the checklist in §4 line by line. For each **H** item, record PASS or FAIL.
  - Fill the "Actual" column of §4.0 in PLAN.md from the generated types: open `src/generated/prisma/models/*.ts` and read the field names.
  - Report every FAIL, and every R item that was not followed, to the owner. **Do not code around a FAIL.**
- Acceptance:
  - Every H item passes, or the owner has signed off on an exception, and the exception is recorded in PLAN.md §9.
  - `npm run typecheck` is still clean, including `src/generated`. If errors appear only inside `src/generated`, stop and report which compiler flag is involved; do not edit generated code.

### Phase 2: Database, models and users (POST-SCHEMA)

From here until the end of T3.7, the full `npm run dev` **will not boot**: JS controllers import Mongoose models that no longer exist. Verify each task with `tsx scripts/router-harness.ts users <group>` plus `npm run smoke -- --only <groups>`.

**T2.1 [POST-SCHEMA] Database client and healthcheck.**
- Files:
  - `git mv` `src/db/index.js`, `src/controllers/healthcheck.controller.js` → `.ts`
  - new: `src/utils/id.ts`
  - secondary touches: `src/utils/env.ts` (`DATABASE_URL: required("DATABASE_URL")`), `src/index.ts` (signal handlers plus the log text `"POSTGRES connection failed"` in the catch)
- Instructions:
  - `db/index.ts` and `healthcheck` as in §5.2.
  - `id.ts` as in §3.5, for the Q1 answer recorded in the Name Map.
- Acceptance:
  - Std checks.
  - `tsx scripts/router-harness.ts healthcheck`, then `GET /api/v1/healthcheck` returns 200 with `{uptime:number,timestamp:string}`.
  - Stop Postgres: the same request returns 503 `"Database is not connected"`.
  - Ctrl-C prints no errors.

**T2.2 [POST-SCHEMA] User model and the auth database lookup.**
- Files:
  - `git mv` `src/models/user.model.js` → `.ts`
  - secondary touches: `src/types/auth.ts` (`AuthUser` re-export; `_id: Id`), `src/middlewares/auth.middleware.ts` (swap the lookup)
- Instructions:
  - `user.model.ts` exactly per §5.1.
  - Token generation uses `env` and sanctioned assertion #1.
  - In the auth middleware:
    - Replace the lookup with `const id = getTokenSubjectId(decoded); const user = id !== undefined && isValidId(id) ? await findAuthUserById(id) : null;`.
    - `getTokenSubjectId` now returns `Id | undefined`.
    - Delete the Mongoose import.
- Acceptance:
  - Std checks.
  - No file under `src/**/*.ts` imports `mongoose`, except via the JS files.

**T2.3 [POST-SCHEMA] Remaining models.**
- Files: `git mv` → `.ts` for `src/models/video.model.js`, `comment.model.js`, `like.model.js`, `playlist.model.js`, `subscription.model.js`, `tweet.model.js`.
- Instructions: exports exactly per §5.1. Each `*Exists` helper is `prisma.x.count({ where: { id } }).then((n) => n > 0)`.
- Acceptance: Std checks.

**T2.4 [POST-SCHEMA] `user.controller.ts`.**
- Files: `git mv` `src/controllers/user.controller.js` → `.ts`.
- Instructions: translate each handler using §3.7, §5.1 and A1/A2, keeping every message and status code. Specifics:
  - **`generateAccessAndRefereshTokens(userId: Id)`** (keep the name):
    - `findUniqueOrThrow`
    - generate the two tokens
    - `update { refreshToken }`
    - return `{ accessToken, refreshToken }`
    - catch any error and rethrow `ApiError(500, "Something went wrong while generating referesh and access token")`
  - **`registerUser`**:
    - `Body<"fullName"|"email"|"username"|"password">`.
    - **FORCED (P5):** if any of the four is not a string, or `trim() === ""`, throw `ApiError(400, "all field are required")`.
    - Existing check: `prisma.user.findFirst({ where: { OR: [{ username: normalizeUsername(username) }, { email: normalizeEmail(email) }] } })` returns 409.
    - Avatar and cover paths via `getFieldFilePath`.
    - Create with `data: { fullName: normalizeFullName, avatar: avatar.url, coverImage: coverImage?.url || "", email: normalizeEmail(email), password: await hashPassword(password), username: normalizeUsername(username) }` and `omit: userPublicOmit`.
    - Respond `res.status(201).json(new ApiResponse(200, createdUser, "User registred successfully"))`. The 201 vs 200 mismatch is kept (P9).
    - Delete the redundant re-fetch; the create already returns the omitted shape.
  - **`loginUser`**:
    - Treat a non-string `email`/`username`/`password` as missing (FORCED, P6).
    - Build `OR` from defined values only (§3.7), with username normalized and email trimmed.
    - `findFirst`; 404 / `isPasswordCorrect` / 401.
    - Tokens.
    - `loggedInUser` via `findUnique` with `omit: userPublicOmit`.
    - Cookies via `COOKIE_OPTIONS`.
  - **`logoutUser`**: `update { refreshToken: null }`, then `clearCookie` ×2 with `COOKIE_OPTIONS`, returning `{}`.
  - **`refreshAccessToken`**:
    - `incomingRefreshToken`: cookie if it is a non-empty string, otherwise `req.body.refreshToken` if it is a non-empty string.
    - Keep the outer try/catch rewrap to 401.
    - **FORCED (P1):** use `const { accessToken, refreshToken: newRefreshToken } = …`, so the new token is actually set and returned.
  - **`changeCurrentPassword`**:
    - **FORCED (P7):** non-string `oldPassword`/`newPassword` returns `ApiError(400, "Invalid old password")`.
    - `findUniqueOrThrow(me.id)`.
    - Compare; 400 if wrong.
    - `update { password: await hashPassword(newPassword) }`.
  - **`getCurrentUser`**: return `getAuthUser(req)`.
  - **`updateAccountDetails`**:
    - Non-string or empty `fullName`/`email` returns 400 "All fields are required".
    - `update` with the normalized values and `omit: userPublicOmit` (owner decision: O1 applied).
  - **`updateUserAvatar` / `updateUserCoverImage`**:
    - **FORCED (P8):** `if (!avatar?.url)` returns 400 with the original message (the cover message stays "Error while uploading on avatar").
    - `omit: userPublicOmit` (owner decision: O1 applied).
  - **`getUserChannelProfile`**: A1 sketch; `username` must be a non-empty string after trim, else 400 "username is missing".
  - **`getWatchHistory`**: A2 sketch.
- Acceptance:
  - Std checks.
  - `tsx scripts/router-harness.ts users healthcheck`, then `npm run smoke -- --only users` passes every Users row in §8.2.

### Phase 3: Remaining controllers, simplest first (POST-SCHEMA)

Each task: `git mv` the controller → `.ts`, translate using §3.7 and §5.4, keep messages and order, then verify with the harness and smoke script.

| Task | File | Specifics | Verify |
|---|---|---|---|
| **T3.1** | `controllers/tweet.controller.ts` | The reference in §3.6. `createTweet` returns the created row (201). `getUserTweets` per A11. `deleteTweet`: `getOwnedTweet` then `delete`. | harness `users tweets`; smoke `--only users,tweets` |
| **T3.2** | `controllers/subscription.controller.ts` | Toggle per §5.4. Messages: "Invalid channel ID", "You can't subscribe to your own channel", "Channel not found". A3/A4 sketches. "Invalid subscriber ID". No existence check on list endpoints (empty array). | harness `users subscriptions`; smoke `--only users,subscriptions` (includes `isSubscribed` on the channel profile) |
| **T3.3** | `controllers/comment.controller.ts` | A5/A6. Keep `Number(page)` / `Number(limit)` and the integer checks in the original order, **before** ID validation. `addComment`: ID, then video exists (404), then content (400), then create (201). Update and delete use `findUnique`, an ownership 403 with the original messages, then `update`/`delete`. | harness `users comments`; smoke `--only users,comments --seed-video` (fixture note below) |
| **T3.4** | `controllers/like.controller.ts` | `toggleLike(target: string, targetId: unknown, userId: Id)` per §5.4, using `likeTargets`. Keep all three response messages. A7. | harness `users tweets comments likes`; smoke `--only users,tweets,comments,likes --seed-video` |
| **T3.5** | `controllers/video.controller.ts` | `removeTempFiles(...paths: Array<string \| undefined>)`. `getOwnedVideo(videoId: unknown, userId: Id)`. A8/A9/A10. `publishAVideo`: same try/catch cleanup; `duration: typeof videoUpload.duration === "number" ? videoUpload.duration : 0`. `updateVideo`: same validation order (ownership after field validation, thumbnail upload after ownership); `fields: Prisma.VideoUpdateInput`. `togglePublishStatus`: `update { isPublished: !video.isPublished }` and respond from the **returned** row. `getVideoById` (owner decision, P3 applied): after the view increment, upsert the viewer's watch-history entry for this video with `watchedAt = now()` (C16). | harness `users videos comments likes`; smoke `--only users,videos,comments,likes` |
| **T3.6** | `controllers/playlist.controller.ts` | Keep `helper` (name and order) returning the playlist. A12/A13 and the mutation sketches. `addVideoToPlaylist`: video ID 400, video exists 404 "Video does not exist", then `helper`, then add. `removeVideoFromPlaylist`: video ID 400, then `helper`, then remove (no existence check). `getUserPlaylists`: "Not a valid ID"; unknown user returns 200 `[]` "Playlists fetched". | harness `users videos playlist`; smoke `--only users,videos,playlist` |
| **T3.7** | `controllers/dashboard.controller.ts` | A14–A17 sketch. `getChannelVideos`: `prisma.video.findMany({ where: { ownerId: me.id }, orderBy: { createdAt: "desc" } })`. | **Full app**: `npm run dev` boots; `npm run smoke` (all groups) passes |

Video fixture note (T3.3, T3.4): comments and video likes need an existing video ID, but the videos controller is ported in T3.5. The `--seed-video` option of `scripts/smoke.ts` therefore inserts a published video owned by user A **directly through Prisma**, using `prisma` from `src/db/index.ts`. Write this option in T3.3; it is only used in harness mode. Once T3.5 is done, the `videos` group creates its video through the API instead.

### Phase 4: Cleanup and documentation

**T4.1 [POST-SCHEMA] Remove transition scaffolding.**
- Run `npm rm mongoose mongoose-aggregate-paginate-v2 express-fileupload`. `express-fileupload` was never imported (P16).
- Remove `allowJs` and `checkJs` from `tsconfig.json`, and `"src/**/*.js"` from the ESLint ignores.
- Delete `scripts/router-harness.ts`, and the `--seed-video` option if it is unused.
- Run `npm run format`.
- Acceptance:
  - `find src -name "*.js" -not -path "src/generated/*"` is empty.
  - `grep -ri mongo src` matches nothing outside comments that mention history.
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm start` all succeed.
  - Full `npm run smoke` passes against `npm start` (the compiled output).

**T4.2 [POST-SCHEMA] Docs and config.**
- Files: `.env.sample` (§6.2), `docker-compose.yml` (§6.3), `README.md` (setup: Node ≥24, `npm i`, copy `.env`, `docker compose up -d`, `npm run db:generate`, `npm run db:migrate`, `npm run dev`; script table; ⚠ pin Prisma 7), `learnings.md`.
- For `learnings.md`: **append** a section "Port to TypeScript + Prisma" covering:
  - `.js` specifiers in `.ts` files
  - Express 5's `string | string[]` params and the `Params<>` helper
  - Prisma's undefined-in-OR trap versus Mongo
  - `$transaction` pagination
  - explicit join tables replacing ObjectId arrays
  - where the Mongoose hooks and methods went

  Do not rewrite the existing sections. Add one line at the top of "Aggregation pipeline" and "Mongoose query filters": "(Historical: Mongo version. See 'Port to TypeScript + Prisma'.)"
- Acceptance: a fresh clone following the README reaches a 200 from `/api/v1/healthcheck`.

### 7.1 Coverage: every `src/` file appears in exactly one porting task

| Task | Files |
|---|---|
| T1.1 | `utils/ApiError`, `utils/ApiResponse`, `utils/asyncHandler`, `constants` |
| T1.2 | `utils/cloudinary`, `middlewares/multer.middleware` |
| T1.3 | `middlewares/auth.middleware` (database line swapped in T2.2) |
| T1.4 | `routes/{user,video,playlist,subscription,like,tweet,comment,dashboard,healthcheck}.routes` |
| T1.5 | `app`, `index` (shutdown handling added in T2.1) |
| T2.1 | `db/index`, `controllers/healthcheck.controller` |
| T2.2 | `models/user.model` |
| T2.3 | `models/{video,comment,like,playlist,subscription,tweet}.model` |
| T2.4 | `controllers/user.controller` |
| T3.1–T3.7 | `controllers/{tweet,subscription,comment,like,video,playlist,dashboard}.controller` |

That is 4 + 2 + 1 + 9 + 2 + 2 + 1 + 6 + 1 + 7 = **35 files**, the full contents of `src/`.

---

## 8. Verification plan

### 8.1 `scripts/smoke.ts` specification

- Runtime: `tsx`, global `fetch`, `FormData`, `Blob`. No dependencies.
- Flags:
  - `--base-url` (default `http://localhost:${PORT}/api/v1`)
  - `--only a,b` (the `users` group always runs first, since it provides tokens)
  - `--record <file>` and `--compare <file>`
  - `--seed-video` (T3.3 only)
  - `--help`
- **Fixtures need no files.** A 1×1 PNG is embedded as base64 and uploaded as `avatar`, `coverImage`, `thumbnail` **and** `videoFile`. Cloudinary's `resource_type: "auto"` accepts it, and `duration` then falls back to 0. If `SMOKE_VIDEO_PATH` is set, that file is used as `videoFile` instead.
- Real Cloudinary credentials are required. Each run leaves about 8 assets behind in Cloudinary (R6).
- Creates users A and B with a per-run suffix (`smoke_<timestamp>_a`). Authenticates with `Authorization: Bearer`, plus cookies where cookies are what's being tested.
- Each check asserts:
  - the HTTP status
  - `success`, `statusCode` and `message` of the envelope (exact message where §8.2 gives one)
  - the **key set** of `data`, or of `data[0]` / `data.docs[0]`
- It prints a PASS/FAIL table and exits with code 1 on any failure.
- `--record` saves a *shape signature* per check: the sorted list of `path:typeof` entries, with array items collapsed to `[]`.
- `--compare` loads a recorded baseline and applies the documented renames before diffing:
  - `_id`→`id`
  - raw `owner`(string)→`ownerId`
  - comment `video`→`videoId`
  - drop `__v`, `watchHistory`

  It reports any remaining difference as a parity break. Expected differences are exactly C1–C14.

### 8.2 Smoke checklist (expected results after the port)

All paths are under `/api/v1`. "Envelope" means `{statusCode, data, message, success}`; errors also carry `errors: []` and `data: null`.

**Healthcheck:** `GET /healthcheck` returns 200 `{uptime, timestamp}`. With the database down, 503 (manual check).

**Users**

| # | Request | Expect |
|---|---|---|
| U1 | `POST /users/register` multipart (fullName, email, username, password, avatar, coverImage) | 201; body statusCode 200; `data` keys = `id, username, email, fullName, avatar, coverImage, createdAt, updatedAt` (no password/refreshToken) |
| U2 | Same username again | 409 "User with same email or username exists" |
| U3 | New username, no avatar | 400 "Avatar file is required" |
| U4 | Missing `password` | 400 "all field are required" (C10) |
| U5 | `POST /users/login {username, password}` | 200; `Set-Cookie` has accessToken and refreshToken (HttpOnly; Secure); `data` = `{user, accessToken, refreshToken}` |
| U6 | Login with only `{email}` | 400 "password is required" |
| U7 | Login with no email or username | 400 "username or email is required" |
| U8 | Login, wrong password | 401 "Invalid user credentials" |
| U9 | Login, unknown user | 404 "User does not exist" |
| U10 | Login as B using only `{username: B}` while A also exists | Logs in as **B** (guards the §3.7 OR rule) |
| U11 | `GET /users/current-user` with no token / `Bearer garbage` / valid token | 401 "Unauthorized request" / 401 "jwt malformed" / 200 user |
| U12 | `POST /users/refresh-token {refreshToken}` | 200; `data` = `{accessToken, refreshToken}`, both non-empty (C7) |
| U13 | Refresh again with the **old** token | 401 "Refresh token is expired or used" |
| U14 | `PATCH /users/update-account {fullName, email}` / `{}` | 200 / 400 "All fields are required" |
| U15 | `PATCH /users/avatar` with a file / without one | 200 / 400 "Avatar file is missing" |
| U16 | `PATCH /users/cover-image` with a file / without one | 200 / 400 "Cover image file is missing" |
| U17 | `GET /users/c/<A.username uppercased>` as B | 200; keys `id, username, email, fullName, avatar, coverImage, subscribersCount, channelsSubscribedToCount, isSubscribed` |
| U18 | `GET /users/c/nouser_xyz` | 404 "channel does not exists" |
| U19 | `GET /users/history` | 200 `[]` (C6) |
| U20 | `POST /users/change-password` with a wrong old password / correct one, then log in with the new password | 400 "Invalid old password" / 200; login 200 |
| U21 | `POST /users/logout`, then refresh with the last refresh token | 200 `{}` with cookies cleared; refresh then 401 |

**Tweets**

| # | Request | Expect |
|---|---|---|
| T1 | `POST /tweets {content:"  hi "}` | 201; `data.content == "hi"`; has `ownerId` |
| T2 | `POST /tweets {content:""}` | 400 "Tweet content is required" |
| T3 | `GET /tweets/user/:A` / `GET /tweets/user/bad` | 200 array, newest first, `owner` = `{id, username, fullName, avatar}` / 400 "Invalid user ID" |
| T4 | `PATCH /tweets/:id` as A / as B / unknown valid ID | 200 / 403 "You can't modify this tweet" / 404 "Tweet not found" |
| T5 | `DELETE /tweets/:id` as A | 200 `{}` "Tweet deleted successfully" |

**Subscriptions**

| # | Request | Expect |
|---|---|---|
| S1 | B: `POST /subscriptions/c/:A` twice | 200 `{isSubscribed:true}`, then `{isSubscribed:false}`; subscribe again for the next checks |
| S2 | A: `POST /subscriptions/c/:A` | 400 "You can't subscribe to your own channel" |
| S3 | Unknown valid ID / `bad` | 404 "Channel not found" / 400 "Invalid channel ID" |
| S4 | `GET /subscriptions/c/:A` | `[{subscribedAt, subscriber:{id,username,fullName,avatar}}]` |
| S5 | `GET /subscriptions/u/:B` | `[{subscribedAt, channel:{…}}]` |
| S6 | `GET /users/c/:A.username` as B | `isSubscribed:true`, `subscribersCount:1` |

**Videos**

| # | Request | Expect |
|---|---|---|
| V1 | `POST /videos` multipart (videoFile, thumbnail, title, description) | 201; `views:0`, `isPublished:true`, `ownerId` |
| V2 | Missing title / description / files | 400 "Title is required" / "Description is required" / "Both a video file and a thumbnail are required"; `public/temp` is empty afterwards |
| V3 | `GET /videos` | 200; `data` keys = exactly the 10 pagination keys; `docs[0]` keys = `id,title,description,thumbnail,videoFile,duration,views,isPublished,createdAt,owner` |
| V4 | `GET /videos?query=<part of title>&sortBy=views&sortType=asc&page=1&limit=1` | Finds it; `limit:1` |
| V5 | `GET /videos?userId=bad` | 400 "Invalid user ID" |
| V6 | `GET /videos/:id` twice | 200; `views` increases by 1 each time; `owner` = `{id,username,fullName,avatar}` |
| V7 | `PATCH /videos/toggle/publish/:id` | 200 `{isPublished:false}` "Video unpublished" |
| V8 | B: `GET /videos/:id` (unpublished) / A: same | 404 "Video not found" / 200 |
| V9 | B: `GET /videos?userId=A` / A: same | Excludes / includes the unpublished video |
| V10 | `PATCH /videos/:id {title:"new"}` as A / as B / `{}` | 200 / 403 "You can't modify this video" / 400 "Provide a title, description or thumbnail to update" |
| V11 | `DELETE /videos/:id` | 200 `{}` (run last, after comments, likes and playlists) |

**Comments**

| # | Request | Expect |
|---|---|---|
| CM1 | `POST /comments/:videoId {content}` | 201; has `videoId`, `ownerId` |
| CM2 | Unknown video / `bad` / empty content | 404 "Video not found" / 400 "Invalid video ID" / 400 "Comment content is required" |
| CM3 | `GET /comments/:videoId?page=1&limit=10` | 10 pagination keys; `docs[0]` = `id, content, createdAt, owner{id,username,avatar}` |
| CM4 | `page=0` / `limit=101` / `page=1.5` | 400 "page must be a positive integer" / 400 "limit must be an integer between 1 and 100" / 400 |
| CM5 | `PATCH /comments/c/:id` as A / as B / unknown | 200 / 403 "You are not allowed to update this comment" / 404 "Comment not found" |
| CM6 | `DELETE /comments/c/:id` as B / as A | 403 "You are not allowed to delete this comment" / 200 `{}` |

**Likes**

| # | Request | Expect |
|---|---|---|
| L1 | `POST /likes/toggle/v/:videoId` ×2 | `{isLiked:true}` "Video liked successfully", then `{isLiked:false}` "Video unliked successfully" |
| L2 | `/likes/toggle/c/:commentId`, `/likes/toggle/t/:tweetId` | Same pattern with "Comment …" / "Tweet …" |
| L3 | `bad` ID / unknown video | 400 "Invalid video ID" / 404 "video not found" |
| L4 | Like the video, then `GET /likes/videos` | Array; item keys = `id,title,description,thumbnail,videoFile,duration,views,createdAt,owner{id,username,avatar}` |
| L5 | Unpublish that video, then `GET /likes/videos` | Excludes it |

**Playlists**

| # | Request | Expect |
|---|---|---|
| PL1 | `POST /playlist {name, description}` / missing name | 201 with `videos: []` / 400 "Playlist name is required" |
| PL2 | `PATCH /playlist/add/:videoId/:playlistId` ×2 | 200; `videos == [videoId]` (no duplicate) |
| PL3 | Add as B / unknown video / bad playlist ID | 403 "Logged in user can't access this playlist" / 404 "Video does not exist" / 400 "Invalid playlist ID" |
| PL4 | `GET /playlist/user/:A` | `[{id,name,description,totalVideos:1,thumbnail,createdAt,updatedAt}]`; an empty playlist has **no** `thumbnail` key |
| PL5 | `GET /playlist/user/<unknown valid id>` / `bad` | 200 `[]` / 400 "Not a valid ID" |
| PL6 | `GET /playlist/:id` | Keys `id,name,description,videos,totalVideos,createdAt,updatedAt,owner`; `videos[0]` is a video card |
| PL7 | `PATCH /playlist/remove/:videoId/:playlistId` | 200; `videos: []` |
| PL8 | `PATCH /playlist/:id {name:"x"}` / `{}` | 200 / 400 "Provide a name or a description to update" |
| PL9 | `DELETE /playlist/:id`, then `GET` it | 200 `{}`; then 404 "Playlist not found" |

**Dashboard**

| # | Request | Expect |
|---|---|---|
| D1 | `GET /dashboard/stats` as A | `{totalVideos, totalViews, totalLikes, totalSubscribers}`, all numbers. After the steps above: `totalSubscribers 1`, `totalViews ≥ 2`. |
| D2 | `GET /dashboard/videos` | Array, newest first, includes unpublished videos |

**Global**

| # | Request | Expect |
|---|---|---|
| G1 | `GET /nope` | 404 (Express default HTML, unchanged) |
| G2 | Any route with no token | 401 envelope |
| G3 | `POST /tweets` with a malformed JSON body | 400 envelope |

### 8.3 Should a test framework be added?

**Defer** vitest/supertest until after the port. Add only the zero-dependency `node:test` unit test for `paginate` (T1.1).

- Parity is an HTTP-level property, and `smoke.ts`, with its optional record/compare against the Mongo baseline, tests exactly that.
- A real suite would need a test database lifecycle and a Cloudinary mock. Both are new design decisions that would slow the port and are better done once the codebase is stable.

Recommended follow-up after Phase 4: vitest + supertest against `app`, a dedicated `DATABASE_URL_TEST` with `prisma migrate reset --force` in `globalSetup`, and `vi.mock("../utils/cloudinary.js")`.

---

## 9. Contract changes (externally visible; nothing else may change)

| # | Change | Where |
|---|---|---|
| C1 | `_id` becomes `id` in every object, including nested `owner`, `subscriber` and `channel`. (Avoidable with Q2 = keep `_id`.) | All responses |
| C2 | ID format changes from 24-hex ObjectId to the Q1 choice (UUID recommended). Strings that Mongo accepted, such as any 12-character string, now get 400 instead of 404. | All `:id` params, `?userId`, JWT `_id` |
| C3 | `__v` is gone. | All raw entities |
| C4 | Raw-entity foreign keys are renamed: `owner` (id string) becomes `ownerId` (tweet, video, comment, playlist); comment `video` becomes `videoId`. Populated responses (`GET /videos/:id`, `GET /tweets/user/:id`) still have `owner` as an object, plus an extra `ownerId`. | Create/update responses, `GET /dashboard/videos` |
| C5 | User objects no longer contain `watchHistory: [ids]`. | register, login `.user`, current-user, update-account, avatar, cover-image |
| C6 | `GET /users/history` returned 500 (`ReferenceError: mongoose is not defined`). It now returns 200 with an array. | P2 |
| C7 | `POST /users/refresh-token` now sets the `refreshToken` cookie to the new token and returns it in `data`. Before, the cookie value was the string `"undefined"` and the field was missing. | P1 |
| C8 | Deletes cascade:<br>• Deleting a video removes its comments, likes, playlist entries and watch-history entries. `GET /comments/:deletedVideoId` returns an empty page; it used to return the orphaned comments.<br>• `totalVideos` in `GET /playlist/user/:id` no longer counts deleted videos.<br>• Deleting a comment or tweet removes its likes. | §4.10 |
| C9 | 500 messages from database-level errors change wording (Prisma instead of Mongo), for example a duplicate email in update-account. The status stays 500. | Any unhandled DB error |
| C10 | Strict input typing, forced by TS:<br>• a missing or non-string register field returns 400 "all field are required" (was 409 or 500)<br>• a missing change-password field returns 400 "Invalid old password" (was 500)<br>• a Cloudinary failure on avatar/cover update returns 400 with the original message (was 500 TypeError)<br>• non-string JSON values on login and update-account count as missing and return 400 (were 500 or cast) | P5–P8 |
| C11 | List sorting adds an `id` tie-break. `sortBy=title` uses the Postgres collation instead of Mongo's binary order. | `GET /videos`, comments |
| C12 | All existing JWTs become invalid after cutover, so every user must log in again. Existing Mongo data is not migrated (§12). | Ops |
| C13 | The order of `videos` in `GET /playlist/:id` is now insertion order. It was unspecified (Mongo natural order). Watch-history order is now `watchedAt` ascending. | A13, A2 |
| C13b | *(Only if the owner picks an implicit m:n for playlists.)* The playlist cover thumbnail and the `videos` order become arbitrary. | A12 |
| C14 | The healthcheck runs a live `SELECT 1` instead of reading the driver's connection state. | `/healthcheck` |
| C15 | The server now fails fast at startup if a required environment variable is missing. Before, it failed later, at the first request that needed the variable. | `utils/env.ts` |
| C16 | Viewing a video (`GET /videos/:videoId`) now records it in the viewer's watch history, so `GET /users/history` returns real entries. (Owner decision: P3 applied.) | `getVideoById` |
| C17 | The update-account, avatar and cover-image responses no longer include `refreshToken`. (Owner decision: O1 applied.) | `user.controller` |

**Not a change:** the pagination object (`docs, totalDocs, limit, page, totalPages, pagingCounter, hasPrevPage, hasNextPage, prevPage, nextPage`), the envelope, the error-handler shape, every route path and method, and cookie names and flags.

---

## 10. Pre-existing issues

Default: **flagged, not fixed.**
- **FORCED**: strict TS makes the literal port impossible, so the fix is part of the port and listed in §9.
- **APPLY**: infrastructure-only fixes that are applied.
- **Optional**: the owner may approve each one separately (Q4).

| # | Issue | Location | Disposition |
|---|---|---|---|
| P1 | `refreshAccessToken` destructures `newRefreshToken`, but the helper returns `refreshToken`. The cookie becomes `"undefined"`, the response lacks the token, and the next refresh always fails. | `user.controller.js:192` | **FORCED** (TS2339) → C7 |
| P2 | `getWatchHistory` uses `mongoose.Types.ObjectId`, but `mongoose` is not imported, so it always returns 500. | `user.controller.js:410` | **FORCED** (no mongoose) → C6 |
| P3 | Nothing ever writes to watch history, so the endpoint can only return `[]`. | `getVideoById` | **APPLY** (owner decision) → C16 |
| P4 | `public/temp` is not tracked. On a fresh clone every upload fails with ENOENT. | repo | **APPLY** in T0.2 (`.gitkeep` + gitignore) |
| P5 | Register checks only `field?.trim() === ""`, so a missing field passes. It then hits `username.toLowerCase()` (TypeError, 500) or an `$or` with undefined. | `user.controller.js:38` | **FORCED** → C10 |
| P6 | Login calls `.trim()` on values that may not be strings. | `user.controller.js:92` | **FORCED** → C10 |
| P7 | Change-password does not validate its inputs; `bcrypt.compare(undefined)` returns 500. | `user.controller.js:212` | **FORCED** → C10 |
| P8 | `if (!avatar.url)` crashes when the upload returns `null`. The cover-image error message says "avatar". | `user.controller.js:277,311` | Null crash **FORCED**; the message is kept (Optional fix) |
| P9 | Register responds with HTTP 201, but the body says `statusCode: 200`. | `user.controller.js:78` | Optional |
| O1 | `update-account`, `avatar` and `cover-image` responses include **`refreshToken`** (`.select("-password")` only). This is a security leak. | `user.controller.js:259,290,324` | **APPLY** (owner decision): switch to `userPublicOmit` → C17 |
| O2 | The email `lowercase` setter is misspelled (`lowecase`), so emails are case-sensitive and `A@x.com` and `a@x.com` can both register. | `user.model.js:19` | Optional (`normalizeEmail` would add `.toLowerCase()`) |
| P10 | `getPlaylistById.totalVideos` counts published videos only, while `getUserPlaylists.totalVideos` counts all of them. | playlist controller | Optional |
| P11 | Anyone can add someone else's unpublished video to their own playlist. Comments can be read and added on unpublished videos. | playlist / comment | Optional |
| P12 | Old Cloudinary assets are never deleted (avatar/cover/thumbnail replaced, video deleted). | user / video | Optional (TODO in code) |
| P13 | Multer keeps `file.originalname`, so concurrent uploads with the same name overwrite each other. `express.static("public")` also serves `public/temp`. | multer, app | Optional (unique filename prefix) |
| P14 | The startup log prints `process.env.PORT`, which is undefined when the default is used. | `index.js:13` | **APPLY** (cosmetic, T1.5) |
| P15 | `.prettierrc` has a `trailingComa` typo and a trailing comma. | repo | **APPLY** (T0.2; effective behavior kept) |
| P16 | `express-fileupload` is listed as a dependency but never imported. | `package.json` | **APPLY** (removed in T4.1) |
| P17 | Mongo had no unique constraint on subscriptions or likes, so a race could create duplicates. | models | Addressed through schema recommendations in §4 (owner's choice) |
| P18 | In Express 5, `req.body` is `undefined` when there is no parseable body, so `const {x} = req.body` throws a 500 TypeError. Example: `POST /tweets` with no Content-Type. | many controllers | Kept for parity; the port behaves the same. Optional: default `req.body ?? {}` |
| P19 | `index.js` calls `dotenv.config()` after the hoisted imports. `app.js` read `CORS_ORIGIN` before dotenv ran, and it only worked because of `--env-file`. | index.js | Fixed structurally by `utils/env.ts` (no behavior change under `npm run dev`) |
| P20 | `connectDB` calls `process.exit(1)` itself, so the `.catch` in `index` is unreachable for connection errors. | db/index | Kept for parity |

---

## 11. Risks, open questions, out of scope

### 11.1 Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | npm `latest` for `prisma` is **8.0.0-rc**. An unpinned install or `npx prisma@latest` pulls the RC, which has a different workflow. | Exact pins (§2.1). Always use the local `npx prisma` or the `npm run db:*` scripts. |
| R2 | The Prisma `undefined` filter semantics differ from Mongo's, which could open a login account-confusion bug. | §3.7 rule, plus smoke check U10. |
| R3 | A malformed ID that reaches a uuid column returns 500 instead of 400. | `parseId` everywhere (§3.5). The smoke "bad id" checks cover every group. |
| R4 | `@types/express` 5 param typing (`string \| string[]`) and route-handler generic inference. | The `Params<>` helper, plus `tests/routes.types.ts` with a documented fallback (T1.4). |
| R5 | Prisma `contains` and the LIKE wildcards `%` / `_`: the original escaped regex metacharacters, so search matched the text literally. | T3.5 must test `?query=%`. If it matches everything, escape with `text.replace(/[\\%_]/g, "\\$&")` before `contains`, and note which way it went in the PR. |
| R6 | The smoke tests need real Cloudinary credentials and leave assets behind. | Use a dev Cloudinary account. Cleanup is out of scope. |
| R7 | The generated client's import extensions under tsx versus tsc. | `importFileExtension = "js"`. If `tsx` fails to resolve generated internals, switch to `"ts"` and add `"allowImportingTsExtensions": true` plus `"rewriteRelativeImportExtensions": true` to `tsconfig.json` (TS ≥5.7). Decided at G.2. |
| R8 | The `pg` adapter's connection timeout defaults to 0 (hang forever). | `connectionTimeoutMillis: 5000` in `PrismaPg`. |
| R9 | From G.2 to T3.7 the full app does not boot. | Router harness plus `--only` smoke. Keep that window short by doing Phase 3 in sequence without pauses. |
| R10 | The owner picks BigInt IDs or counters. | H requirement in §4.1. |
| R11 | TS 5.9 will eventually need bumping to 6 or 7. | Deferred. Track `typescript-eslint` support. |

### 11.2 Open questions, most blocking first

**Resolved by the owner on 2026-12-01:**
- Q1: UUID.
- Q2: `id`.
- Q3: explicit join table with an ordering column for playlist videos; watch history per §4.9.
- Q4: apply O1 and P3 (plus the FORCED P1 and P2); every other item stays as is and is listed in `docs/port/DEVIATIONS.md`.
- Q5: yes. The baseline is recorded from the original app against an empty Atlas database.

The original questions follow for reference.

1. **Q1. ID strategy** (blocks G.2, `utils/id.ts`, C2). Recommended: `String @id @default(uuid(7)) @db.Uuid`. The alternatives are cuid or autoincrement Int; the plan supports each via §3.5.
2. **Q2. Keep `_id` in the JSON, or switch to `id`?** (Blocks T1.1 `ApiResponse`.) Recommended: switch to **`id`** and document it (C1). Keeping `_id` means a recursive response transform, which hides the real schema.
3. **Q3. Explicit join tables for playlist videos and watch history** (blocks the gate). The plan treats playlist order as a hard requirement. Confirm, or accept C13b.
4. **Q4. Optional fixes to fold in now.** The default is none. Recommended yes for **O1** (the refreshToken leak) and P3 (record watch history); the rest can wait.
5. **Q5. Baseline recording.** Is the original Mongo app, with Cloudinary, still runnable? If yes, T1.6 records a baseline and parity becomes machine-checked. If no, parity rests on the §8.2 checklist alone.

### 11.3 Out of scope

- **Data migration from MongoDB.** Out of scope: the deployment has no production data, and every JWT is invalidated anyway (C12).
  - Optional separate track, if ever needed:
    1. `mongoexport` each collection.
    2. A one-off `scripts/migrate-from-mongo.ts` generates new IDs and an `ObjectId → newId` map.
    3. Insert in FK order: users (bcrypt hashes copied as they are, `refreshToken` dropped), videos, tweets, comments, subscriptions, likes, playlists (then `PlaylistVideo` rows in array order with increasing `addedAt`), watch history.
    4. Preserve `createdAt`/`updatedAt`.
    5. Skip orphans.
- Product changes beyond the listed fixes, performance work (search indexes such as `pg_trgm`), CI, deployment, and a test framework (§8.3).
