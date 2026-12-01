import dotenv from "dotenv";

dotenv.config({ path: "./.env", quiet: true });

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const optional = (name: string): string | undefined =>
  process.env[name] || undefined;

export const env = {
  PORT: Number(process.env.PORT) || 8000,
  CORS_ORIGIN: optional("CORS_ORIGIN"),
  DATABASE_URL: optional("DATABASE_URL") ?? "",
  ACCESS_TOKEN_SECRET: required("ACCESS_TOKEN_SECRET"),
  ACCESS_TOKEN_EXPIRY: required("ACCESS_TOKEN_EXPIRY"),
  REFRESH_TOKEN_SECRET: required("REFRESH_TOKEN_SECRET"),
  REFRESH_TOKEN_EXPIRY: required("REFRESH_TOKEN_EXPIRY"),
  CLOUDINARY_CLOUD_NAME: required("CLOUDINARY_CLOUD_NAME"),
  CLOUDINARY_API_KEY: required("CLOUDINARY_API_KEY"),
  CLOUDINARY_API_SECRET: required("CLOUDINARY_API_SECRET"),
} as const;
