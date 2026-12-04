require("dotenv").config();

const crypto = require("node:crypto");
const mysql = require("mysql2/promise");
const { getExpiryDate, hashPassword } = require("./server.cjs");

const DEMO_GYM_ID = "b07d5059-57c4-4a77-9b83-2f2cdb514cff";
const DEMO_GYM_NAME = "BondTech Test Gym";
const DEMO_GYM_SLUG = "bondtech-test-gym";
const DEMO_OWNER_EMAIL = String(process.env.DEMO_OWNER_EMAIL || "owner@bondtech.local").trim().toLowerCase();
const DEMO_OWNER_PASSWORD = String(process.env.DEMO_OWNER_PASSWORD || "");
const PLATFORM_ADMIN_EMAIL = String(process.env.PLATFORM_ADMIN_EMAIL || "admin@bondtech.local").trim().toLowerCase();
const PLATFORM_ADMIN_PASSWORD = String(process.env.PLATFORM_ADMIN_PASSWORD || "");

function requiredConfiguration() {
  const missing = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_DATABASE"]
    .filter((key) => !String(process.env[key] || "").trim());
  if (missing.length) {
    throw new Error(`Missing MySQL configuration: ${missing.join(", ")}.`);
  }
  if (process.env.SEED_DEMO_DATA !== "true") {
    throw new Error("Set SEED_DEMO_DATA=true to confirm this local demo-data operation.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(DEMO_OWNER_EMAIL)) {
    throw new Error("DEMO_OWNER_EMAIL must be a valid email address.");
  }
  if (DEMO_OWNER_PASSWORD.length < 12) {
    throw new Error("Set DEMO_OWNER_PASSWORD to a password with at least 12 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(PLATFORM_ADMIN_EMAIL)) {
    throw new Error("PLATFORM_ADMIN_EMAIL must be a valid email address.");
  }
  if (PLATFORM_ADMIN_PASSWORD.length < 12) {
    throw new Error("Set PLATFORM_ADMIN_PASSWORD to a password with at least 12 characters.");
  }
  if (PLATFORM_ADMIN_EMAIL === DEMO_OWNER_EMAIL) {
    throw new Error("Use different emails for the Super Admin and demo gym owner.");
  }
}

function dateDaysAgo(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

async function upsertRows(connection, table, rows, keyFields) {
  const fields = Object.keys(rows[0]);
  const columns = fields.map((field) => `\`${field}\``).join(", ");
  const placeholders = fields.map(() => "?").join(", ");
  const updateFields = fields.filter((field) => !keyFields.includes(field));
  const updates = updateFields.map((field) => `\`${field}\` = VALUES(\`${field}\`)`).join(", ");
  const sql = `INSERT INTO \`${table}\` (${columns}) VALUES (${placeholders})
    ON DUPLICATE KEY UPDATE ${updates}`;
  for (const row of rows) {
    await connection.execute(sql, fields.map((field) => row[field]));
  }
}

async function main() {
  requiredConfiguration();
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
      const passwordHash = await hashPassword(DEMO_OWNER_PASSWORD);
      const [existingUsers] = await connection.execute(
        "SELECT id FROM users WHERE email = ? LIMIT 1 FOR UPDATE",
        [DEMO_OWNER_EMAIL]
      );
      const ownerId = existingUsers[0]?.id || crypto.randomUUID();

      await connection.execute(
        `INSERT INTO users (id, email, password_hash, email_verified_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP(3))`,
        [ownerId, DEMO_OWNER_EMAIL, passwordHash]
      );
      await connection.execute(
        `INSERT INTO gyms (id, name, slug, subscription_plan, subscription_status)
         VALUES (?, ?, ?, 'starter', 'trialing')
         ON DUPLICATE KEY UPDATE name = VALUES(name), slug = VALUES(slug)`,
        [DEMO_GYM_ID, DEMO_GYM_NAME, DEMO_GYM_SLUG]
      );
      await connection.execute(
        `INSERT INTO gym_memberships (user_id, gym_id, role)
         VALUES (?, ?, 'owner')
         ON DUPLICATE KEY UPDATE role = 'owner'`,
        [ownerId, DEMO_GYM_ID]
      );

      const platformAdminPasswordHash = await hashPassword(PLATFORM_ADMIN_PASSWORD);
      const [existingPlatformAdmins] = await connection.execute(
        "SELECT id FROM users WHERE email = ? LIMIT 1 FOR UPDATE",
        [PLATFORM_ADMIN_EMAIL]
      );
      const platformAdminId = existingPlatformAdmins[0]?.id || crypto.randomUUID();
      await connection.execute(
        `INSERT INTO users (id, email, password_hash, email_verified_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP(3))`,
        [platformAdminId, PLATFORM_ADMIN_EMAIL, platformAdminPasswordHash]
      );
      await connection.execute(
        `INSERT INTO platform_admins (user_id)
         VALUES (?)
         ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)`,
        [platformAdminId]
      );

      const today = new Date().toISOString().slice(0, 10);
      const memberRows = [
        {
          gym_id: DEMO_GYM_ID,
          id: "GYM-00001",
          name: "Aarav Sharma",
          phone: "9000000001",
          plan: "Monthly",
          joining_date: dateDaysAgo(8),
          expiry_date: getExpiryDate(dateDaysAgo(8), "Monthly"),
          plan_fee: 1500,
          fee_received: 1500,
          payment_method: "UPI",
          payment_status: "Paid",
          payment_date: dateDaysAgo(8),
          transaction_id: "DEMO-UPI-001",
          payment_completed: true,
          status: "Active",
          photo: "",
        },
        {
          gym_id: DEMO_GYM_ID,
          id: "GYM-00002",
          name: "Meera Iyer",
          phone: "9000000002",
          plan: "Quarterly",
          joining_date: dateDaysAgo(35),
          expiry_date: getExpiryDate(dateDaysAgo(35), "Quarterly"),
          plan_fee: 4200,
          fee_received: 2100,
          payment_method: "Cash",
          payment_status: "Pending",
          payment_date: today,
          transaction_id: "",
          payment_completed: false,
          status: "Active",
          photo: "",
        },
        {
          gym_id: DEMO_GYM_ID,
          id: "GYM-00003",
          name: "Kabir Patel",
          phone: "9000000003",
          plan: "Half Year",
          joining_date: dateDaysAgo(70),
          expiry_date: getExpiryDate(dateDaysAgo(70), "Half Year"),
          plan_fee: 7000,
          fee_received: 7000,
          payment_method: "Card",
          payment_status: "Paid",
          payment_date: dateDaysAgo(70),
          transaction_id: "DEMO-CARD-003",
          payment_completed: true,
          status: "Active",
          photo: "",
        },
        {
          gym_id: DEMO_GYM_ID,
          id: "GYM-00004",
          name: "Demo Expired Member",
          phone: "9000000004",
          plan: "Monthly",
          joining_date: dateDaysAgo(65),
          expiry_date: getExpiryDate(dateDaysAgo(65), "Monthly"),
          plan_fee: 1500,
          fee_received: 1500,
          payment_method: "Cash",
          payment_status: "Paid",
          payment_date: dateDaysAgo(65),
          transaction_id: "DEMO-CASH-004",
          payment_completed: true,
          status: "Expired",
          photo: "",
        },
      ];
      await upsertRows(connection, "members", memberRows, ["gym_id", "id"]);
      await connection.execute(
        `INSERT INTO gym_counters (gym_id, member_sequence, request_sequence)
         VALUES (?, 4, 0)
         ON DUPLICATE KEY UPDATE
           member_sequence = GREATEST(member_sequence, 4)`,
        [DEMO_GYM_ID]
      );
      await connection.commit();
      console.log(`Seeded "${DEMO_GYM_NAME}" (${DEMO_GYM_SLUG}) with 4 members.`);
      console.log(`Owner login email: ${DEMO_OWNER_EMAIL}`);
      console.log(`Super Admin login email: ${PLATFORM_ADMIN_EMAIL}`);
      console.log("Set both login passwords in your local .env; keep those credentials private.");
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
  console.error("Demo gym setup failed:", error.message || error);
  process.exitCode = 1;
});
