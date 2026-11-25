import app from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";

const PORT: Number = env.PORT;

app.listen(PORT, () => {
    logger.info(`Server is running at Port ${PORT}`);
    if (env.NODE_ENV === "development") {
        logger.info(`Api Root Url: http://localhost:${PORT}/api`);
        logger.info(`Api Health: http://localhost:${PORT}/api/health`);
        // logger.info(`Api Documentation: http://localhost:${PORT}/docs`);
    }
});
