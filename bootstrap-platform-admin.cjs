require("dotenv").config();

const crypto = require("node:crypto");
const mysql = require("mysql2/promise");
const { hashPassword } = require("./server.cjs");

async function main() {
  const missing = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_DATABASE"]
    .filter((key) => !String(process.env[key] || "").trim());
  if (missing.length) {
    throw new Error(`Missing MySQL configuration: ${missing.join(", ")}.`);
  }

  const email = String(process.env.PLATFORM_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.PLATFORM_ADMIN_PASSWORD || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Set PLATFORM_ADMIN_EMAIL to a valid email address.");
  }
  if (password.length < 12) {
    throw new Error("Set PLATFORM_ADMIN_PASSWORD to a password with at least 12 characters.");
  }

  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST,
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: 2,
    queueLimit: 0,
    dateStrings: true,
    timezone: "Z",
  });

  try {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute(
        "SELECT id FROM users WHERE email = ? LIMIT 1 FOR UPDATE",
        [email]
      );
      const userId = users[0]?.id || crypto.randomUUID();
      if (users.length) {
        const [memberships] = await connection.execute(
          "SELECT gym_id FROM gym_memberships WHERE user_id = ? LIMIT 1",
          [userId]
        );
        if (memberships.length) {
          throw new Error("Use a separate email for the Super Admin account; this account already belongs to a gym.");
        }
        await connection.execute(
          "UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP(3)) WHERE id = ?",
          [await hashPassword(password), userId]
        );
      } else {
        await connection.execute(
          "INSERT INTO users (id, email, password_hash, email_verified_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))",
          [userId, email, await hashPassword(password)]
        );
      }

      await connection.execute(
        "INSERT INTO platform_admins (user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)",
        [userId]
      );
      await connection.commit();
      console.log(`Super Admin login is ready for ${email}.`);
      console.log("The password is the value of PLATFORM_ADMIN_PASSWORD in your local .env.");
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Super Admin bootstrap failed:", error.message || error);
  process.exitCode = 1;
});
