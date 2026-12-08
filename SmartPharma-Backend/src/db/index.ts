import { env } from "../config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as relations from "./relations";
import * as schema from "./schema";

const pool = new Pool({
    connectionString: env.DATABASE_URL,
});

export { pool };

const logger = env.NODE_ENV === "development";

export const db = drizzle({
    client: pool,
    schema: { ...schema, ...relations },
    logger: logger,
});
