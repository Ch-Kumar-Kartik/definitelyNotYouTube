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
| T1.5 | Boot check: `npm run dev` on MongoDB. | The ported app was started with the original project's `.env` (`tsx --env-file=…`). All modules loaded and env validation passed; startup stopped at the Mongo connection because the Atlas cluster hostname in that `.env` no longer resolves (ENOTFOUND, also via 8.8.8.8). | The Atlas cluster appears to be gone; nothing in the port can fix that. |
| T1.6 | Record the baseline against the original app on its configured Mongo. | Recorded against a throwaway local `mongo:8` Docker container (`MONGODB_URI` overridden in the environment; the original `.env` still supplied the Cloudinary and JWT settings and was never read). The container was removed afterwards; the `mongo:8` image remains on the machine. | The Atlas cluster is unreachable (see T1.5). |
| T1.6 | `--record` saves signatures. | In `--record` mode, failed expectations are noted but do not abort the check (soft failures), so fixtures still get created on the old app. | Without this, the first `_id`-vs-`id` mismatch stopped user creation and the baseline was incomplete. |
| T1.6 | Smoke spec in §8.1. | Added `SMOKE_UNKNOWN_ID` (default: the all-zero UUID); the baseline used `000000000000000000000000`. | "Unknown but valid ID" checks need an ID valid for the server's ID format. |
| T1.6 | About 8 Cloudinary assets per run. | A full run uploads about 25 small PNGs (every avatar, cover image, thumbnail and video-file upload). | Every route that takes a file is exercised. |
| T1.6 | — | Added `docs/port/baseline-report.txt`: the human-readable result of the recording run (JWTs redacted). | Shows which checks the original app already fails, and why. |
| T1.6 | `--seed-video` | Not written yet. | PLAN amendment: it is written in T3.3, the first task that needs it. |
| T1.4 | Port route files. | Content is unchanged apart from Prettier formatting (quotes, semicolons, 2-space indent). | The original route code was already valid TS under NodeNext. |

| G.1 | The owner designs `schema.prisma`. | On 2026-12-21 the owner asked Claude to choose between the two diagrams and set up Prisma. `diagrams/schema` was chosen; `diagrams/new_schema` has no playlists, tweets or `username` and would change the API. | Owner request. |
| §6.3 | `postgres:17-alpine`, port 5432. | `postgres:17` (already on the machine), bound to 127.0.0.1. | No extra download; not exposed to the network. |
| T2–T3 | One task at a time, verified through the router harness. | Ported in one pass, verified on the full app; the harness was deleted unused and `--seed-video` was never written. | Not needed. |
| §8 | Smoke run with real Cloudinary credentials. | None were available, so `uploader.upload` was stubbed for the run. Real uploads are unverified on the port. | — |
| R5 | Escape `%` / `_` only if needed. | Escaped; `%`, `_` and `\\` were checked to match literally. | — |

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
| — | Two tokens signed for one user within the same second are identical, so a refresh that fast does not invalidate the old token. | `models/user.model` |
| — | Like and subscription toggles are delete-then-create; two simultaneous requests can hit the unique constraint and return 500. | `like.controller`, `subscription.controller` |
| — | `getVideoById` increments `views` on every fetch, including the owner's own views. | `video.controller` |
| — | `registerUser` does not delete Multer's temp files when it fails before uploading (e.g. missing avatar, or a validation error), so they stay in `public/temp`. Seen during the baseline run. | `user.controller` `registerUser` |
