import "dotenv/config";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
    throw new Error(
        "TEST_DATABASE_URL is required, e.g. postgresql://postgres:postgres@localhost:5432/smartpharma_test"
    );
}

const databaseName = new URL(testDatabaseUrl).pathname.replace(/^\//, "");

if (!databaseName.endsWith("_test")) {
    throw new Error(
        "TEST_DATABASE_URL must point to a database whose name ends with _test"
    );
}

process.env.DATABASE_URL = testDatabaseUrl;
process.env.NODE_ENV = "test";
process.env.REQUIRE_EMAIL_VERIFICATION = "false";
