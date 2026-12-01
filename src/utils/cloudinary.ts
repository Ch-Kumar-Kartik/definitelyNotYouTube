import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import fs from "fs";
import { env } from "./env.js";

const uploadOnCloudinary = async (
  localFilePath: string | undefined,
): Promise<UploadApiResponse | null> => {
  try {
    if (!localFilePath) return null;

    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
    });

    const response = await cloudinary.uploader.upload(localFilePath, {
      resource_type: "auto",
    });

    fs.unlinkSync(localFilePath);
    return response;
  } catch (error) {
    console.error(
      "Cloudinary upload failed:",
      (error instanceof Error && error.message) || error,
    );
    if (localFilePath && fs.existsSync(localFilePath)) {
      fs.unlinkSync(localFilePath);
    }
    return null; // caller should treat this as a failed upload, not a missing file
  }
};

export { uploadOnCloudinary };
