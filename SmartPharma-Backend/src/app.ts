import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { httpLogger } from "./config/http-logger";
import router from "./routes";
import { errorHandlerMiddleware, notFoundMiddleware } from "./middlewares";

const app = express();

app.use(express.json());
app.use(httpLogger);
app.use(
    cors({
        origin: [],
        credentials: true,
    })
);
app.use(cookieParser());

app.use("/api", router);

app.use(notFoundMiddleware);
app.use(errorHandlerMiddleware);

export default app;
