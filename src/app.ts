import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./utils/env.js";

//routes import (ESM hoists imports, so their position in the file does not change when they load)
import userRouter from "./routes/user.routes.js";
import healthcheckRouter from "./routes/healthcheck.routes.js";
import tweetRouter from "./routes/tweet.routes.js";
import subscriptionRouter from "./routes/subscription.routes.js";
import videoRouter from "./routes/video.routes.js";
import commentRouter from "./routes/comment.routes.js";
import likeRouter from "./routes/like.routes.js";
import playlistRouter from "./routes/playlist.routes.js";
import dashboardRouter from "./routes/dashboard.routes.js";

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

//routes declaration
app.use("/api/v1/healthcheck", healthcheckRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/tweets", tweetRouter);
app.use("/api/v1/subscriptions", subscriptionRouter);
app.use("/api/v1/videos", videoRouter);
app.use("/api/v1/comments", commentRouter);
app.use("/api/v1/likes", likeRouter);
app.use("/api/v1/playlist", playlistRouter);
app.use("/api/v1/dashboard", dashboardRouter);

// http://localhost:8000/api/v1/users/register

// error handler: turns any error passed to next(err) into the same JSON shape as ApiResponse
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

export { app };
