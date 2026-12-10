import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { httpLogger } from "./config/http-logger";
import { errorHandlerMiddleware, notFoundMiddleware } from "./middlewares";
import router from "./routes";

const app = express();

app.disable("x-powered-by");

if (env.TRUST_PROXY > 0) {
    app.set("trust proxy", env.TRUST_PROXY);
}

app.use(helmet());
app.use(compression());
app.use(express.json({ limit: "100kb" }));
app.use(httpLogger);
app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin || env.CORS_ORIGINS.includes(origin)) {
                callback(null, true);
                return;
            }

            callback(null, false);
        },
        credentials: true,
        allowedHeaders: ["Content-Type", "Authorization", "X-Pharmacy-Id"],
        exposedHeaders: ["Retry-After"],
    })
);
app.use(cookieParser());

app.use("/api", router);

app.use(notFoundMiddleware);
app.use(errorHandlerMiddleware);

export default app;
