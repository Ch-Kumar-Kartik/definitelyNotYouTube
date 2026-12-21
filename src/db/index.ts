import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "../utils/env.js";

const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL,
  // pg waits forever by default
  connectionTimeoutMillis: 5_000,
});

export const prisma = new PrismaClient({ adapter });

export const isDatabaseReachable = async (): Promise<boolean> => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
};

export const disconnectDB = (): Promise<void> => prisma.$disconnect();

const connectDB = async (): Promise<void> => {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    console.log(
      `PostgreSQL connected !! DB HOST: ${new URL(env.DATABASE_URL).host}`,
    );
  } catch (error) {
    console.log("POSTGRES connection FAILED", error);
    process.exit(1);
  }
};

export default connectDB;
