import { env } from "./utils/env.js";
import connectDB, { disconnectDB } from "./db/index.js";
import { app } from "./app.js";

connectDB()
  .then(() => {
    const server = app.listen(env.PORT, () => {
      console.log(`Server is running at port : ${env.PORT}`);
    });

    const shutdown = () => {
      server.close(() => void disconnectDB());
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  })
  .catch((err: unknown) => {
    console.log("POSTGRES connection failed", err);
  });
