import { initializeDatabase } from "../src/lib/db";

initializeDatabase();
console.log(`Database initialized at ${process.env.DATABASE_PATH ?? "./data/anyrouter.db"}`);
