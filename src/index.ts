import { env } from "./utils/env.js";
import connectDB from "./db/index.js";
import { app } from "./app.js";

connectDB()
  .then(() => {
    app.listen(env.PORT, () => {
      console.log(`Server is running at port : ${env.PORT}`);
    });
  })
  .catch((err: unknown) => {
    console.log("MONGO db connection failed", err);
  });
