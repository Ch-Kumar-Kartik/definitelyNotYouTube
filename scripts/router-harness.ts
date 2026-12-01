/*
    Router harness: serves only the routers named on the command line, so a
    route group can be checked before every controller has been ported.

        tsx scripts/router-harness.ts users tweets

    The middleware stack and error handler below are copied from src/app.ts.
    Keep them in sync with src/app.ts. This file is deleted in T4.1.
*/
import express, { type ErrorRequestHandler, type Router } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "../src/utils/env.js";
import connectDB from "../src/db/index.js";

const routers: Record<string, () => Promise<{ default: Router }>> = {
  healthcheck: () => import("../src/routes/healthcheck.routes.js"),
  users: () => import("../src/routes/user.routes.js"),
  tweets: () => import("../src/routes/tweet.routes.js"),
  subscriptions: () => import("../src/routes/subscription.routes.js"),
  videos: () => import("../src/routes/video.routes.js"),
  comments: () => import("../src/routes/comment.routes.js"),
  likes: () => import("../src/routes/like.routes.js"),
  playlist: () => import("../src/routes/playlist.routes.js"),
  dashboard: () => import("../src/routes/dashboard.routes.js"),
};

const names = process.argv.slice(2);
const unknown = names.filter((name) => !Object.hasOwn(routers, name));
if (names.length === 0 || unknown.length > 0) {
  console.error(
    `usage: tsx scripts/router-harness.ts <name> [<name>...]\nnames: ${Object.keys(routers).join(" ")}` +
      (unknown.length > 0 ? `\nunknown: ${unknown.join(" ")}` : ""),
  );
  process.exit(1);
}

const app = express();

app.use(
  cors({
    origin: env.CORS_ORIGIN,
    credentials: true,
  }),
);
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(express.static("public"));
app.use(cookieParser());

for (const name of names) {
  const load = routers[name];
  if (!load) continue;
  const router = (await load()).default;
  app.use(`/api/v1/${name}`, router);
}

const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  // anything can be thrown; read only the fields this handler needs
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    statusCode?: unknown;
    status?: unknown;
    message?: unknown;
    errors?: unknown;
  };
  const statusCode =
    (typeof e.statusCode === "number" && e.statusCode) ||
    (typeof e.status === "number" && e.status) ||
    500;

  return res.status(statusCode).json({
    statusCode,
    data: null,
    message:
      (typeof e.message === "string" && e.message) || "Internal Server Error",
    success: false,
    errors: e.errors || [],
  });
};

app.use(errorHandler);

await connectDB();
app.listen(env.PORT, () => {
  console.log(
    `Router harness on port ${env.PORT}: /api/v1/{${names.join(",")}}`,
  );
});
