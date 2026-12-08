import { pgGenerate } from "drizzle-dbml-generator";
import * as schema from "../db/schema";

pgGenerate({ schema, out: "./docs/database/schema.dbml", relational: false });
