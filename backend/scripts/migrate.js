// Apply one migration file to a database.
//
// Usage (from the backend folder):
//   node scripts/migrate.js .env migrations/009_expenses.sql        (local)
//   node scripts/migrate.js .env.aiven migrations/009_expenses.sql  (live)
//
// Runs each statement in order and stops at the first error.
const fs = require("fs");
const mysql = require("mysql2");

const [envFile, sqlFile] = process.argv.slice(2);

if (!envFile || !sqlFile) {
    console.log("Usage: node scripts/migrate.js <envFile> <migration.sql>");
    process.exit(1);
}

require("dotenv").config({ path: envFile, quiet: true, override: true });

const statements = fs
    .readFileSync(sqlFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

const useSsl = envFile.includes("aiven") || process.env.DB_SSL === "true";

const db = mysql
    .createConnection({
        host: process.env.DB_HOST,
        port: process.env.DB_PORT,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined
    })
    .promise();

(async () => {
    try {
        for (const [i, statement] of statements.entries()) {
            const [result] = await db.query(statement);
            const rows = result.affectedRows !== undefined ? ` (rows: ${result.affectedRows})` : "";
            console.log(`OK ${i + 1}/${statements.length}: ${statement.split("\n")[0].slice(0, 60)}${rows}`);
        }
    } catch (err) {
        console.log("ERROR:", err.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
