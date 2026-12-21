import { isDatabaseReachable } from "../db/index.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const healthcheck = asyncHandler(async (_req, res) => {
  const data = {
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  };

  if (!(await isDatabaseReachable())) {
    throw new ApiError(503, "Database is not connected");
  }

  return res.status(200).json(new ApiResponse(200, data, "OK"));
});

export { healthcheck };
