/*
    Compile-only check (never executed): typed asyncHandler handlers must be
    accepted by Express 5 routers next to Multer middleware.
*/
import { Router } from "express";
import { upload } from "../src/middlewares/multer.middleware.js";
import {
  asyncHandler,
  type Body,
  type Params,
} from "../src/utils/asyncHandler.js";

const router = Router();

const updateHandler = asyncHandler<Params<"videoId">, Body<"title">>(
  async (req, res) => res.json(req.params.videoId),
);

const addHandler = asyncHandler<Params<"videoId" | "playlistId">>(
  async (req, res) => res.json([req.params.videoId, req.params.playlistId]),
);

router.route("/:videoId").patch(upload.single("thumbnail"), updateHandler);
router.route("/add/:videoId/:playlistId").patch(addHandler);

export default router;
