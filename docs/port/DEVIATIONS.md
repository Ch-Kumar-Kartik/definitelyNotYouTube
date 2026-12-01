# Port deviations log

Every place where the implementation departs from `PLAN.md`, and every pre-existing issue that was seen but intentionally left alone.

## Owner decisions (2026-12-01)

| Question | Decision |
|---|---|
| Q1 ID strategy | UUID |
| Q2 Response key | `id` (no `_id` transform) |
| Q3 Join tables | Explicit join table with an ordering column for playlist videos; watch history per PLAN §4.9 |
| Q4 Optional fixes | Apply O1 (no `refreshToken` in update-account / avatar / cover-image responses) and P3 (record watch history on video view). P1 and P2 were already FORCED. |
| Q5 Mongo baseline | Yes. Recorded from the original app against an empty Atlas database. |

## Deviations from PLAN.md

| Task | Plan said | What was done | Why |
|---|---|---|---|
| T0.1 | Baseline task listed only the original files. | `PLAN.md` and this file were committed separately, right after the baseline commit. | The baseline commit stays an untouched copy of the original code. |
| T0.2 | Fix the invalid `./dist` entry in `.gitignore`. | `./dist` was actually in `.prettierignore`; it was replaced there with `dist`, and `dist/` was added to `.gitignore`. | The plan misattributed the file. |
| T0.2 | `npm i` installs everything. | npm blocked the install scripts of `bcrypt`, `esbuild`, `prisma` and `@prisma/engines` (not covered by `allowScripts`). Nothing was approved. `bcrypt` and `tsx` were verified to work without them. | Approving install scripts changes project config; left for the owner. The `prisma`/`@prisma/engines` scripts may matter for `prisma migrate`/`generate` at the gate. |
| T0.2 | `npx eslint .` passes with nothing to lint. | ESLint 10 exits with an error when every file is ignored; this resolved itself once T1.1 added `.ts` files. | Tool behavior. |
| T1.1 | ESLint config as in §2.4. | Added `allowForKnownSafeCalls` for `describe`/`it` from `node:test` to `no-floating-promises`. | `node:test`'s `describe`/`it` return promises; the test runner handles them. |
| T1.3 | `getAuthUser(req: { user?: AuthUser \| undefined })`. | Signature is `{ user?: AuthUser }`. | While `AuthUser` is `unknown`, `\| undefined` is flagged as redundant; the optional property already includes `undefined`. |
| T1.3 | Pre-gate lookup through the JS model. | The result is typed `unknown` (`const user: unknown = await User.findById(...)`). | With `checkJs: false` the JS model is `any`; assigning to `unknown` keeps `any` out of TS code. Removed in T2.2. |
| T1.3 | `eslint-disable-next-line @typescript-eslint/no-namespace` in `express.d.ts`. | Directive omitted; a plain comment remains. | The rule does not fire on `declare global` namespaces, so ESLint reported the directive as unused. |
| T1.4 | Lint with `recommendedTypeChecked`. | Turned off `@typescript-eslint/require-await`. | `asyncHandler` takes async functions; several original handlers (e.g. `getCurrentUser`, `healthcheck`) have nothing to await. |
| T1.4 | Port route files. | Content is unchanged apart from Prettier formatting (quotes, semicolons, 2-space indent). | The original route code was already valid TS under NodeNext. |

## Noticed, not changed

These are pre-existing behaviors kept for parity (PLAN §10). FORCED and APPLY items are not listed here; they appear in PLAN §9.

| # | Issue | Location |
|---|---|---|
| P8 (message) | The cover-image upload error message says "Error while uploading on avatar". | `user.controller` `updateUserCoverImage` |
| P9 | Register responds with HTTP 201, but the body says `statusCode: 200`. | `user.controller` `registerUser` |
| O2 | The email lowercase setter was misspelled (`lowecase`), so emails are case-sensitive and differently-cased duplicates can register. | `models/user.model` |
| P10 | `getPlaylistById.totalVideos` counts published videos only; `getUserPlaylists.totalVideos` counts all of them. | `playlist.controller` |
| P11 | Anyone can add someone else's unpublished video to their own playlist. Comments can be read and added on unpublished videos. | `playlist.controller`, `comment.controller` |
| P12 | Old Cloudinary assets are never deleted (replaced avatar, cover or thumbnail; deleted video). | `user.controller`, `video.controller` |
| P13 | Multer keeps `file.originalname`, so concurrent uploads with the same name overwrite each other. `express.static("public")` also serves `public/temp`. | `multer.middleware`, `app` |
| P17 | No unique constraint on subscriptions or likes in Mongo, so a race can create duplicates. The Postgres schema may add constraints (owner's choice). | models / schema |
| P18 | In Express 5, `req.body` is `undefined` when there is no parseable body, so destructuring it throws a 500 TypeError (e.g. `POST /tweets` with no Content-Type). | many controllers |
| P20 | `connectDB` calls `process.exit(1)` itself, so the `.catch` in `index` never runs for connection errors. | `db/index`, `index` |
| — | Change-password does not validate `newPassword`, so an empty string is accepted and hashed. | `user.controller` `changeCurrentPassword` |
| — | `getVideoById` increments `views` on every fetch, including the owner's own views. | `video.controller` |
