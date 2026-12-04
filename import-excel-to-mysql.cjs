require("dotenv").config();

const path = require("node:path");
const XLSX = require("xlsx");
const mysql = require("mysql2/promise");
const { getExpiryDate } = require("./server.cjs");

const gymSlug = String(process.env.GYM_SLUG || "").trim().toLowerCase();
const requiredConfig = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_DATABASE"];
const missing = requiredConfig.filter((key) => !String(process.env[key] || "").trim());

if (missing.length || !gymSlug) {
  const configError = missing.length ? `Missing MySQL configuration: ${missing.join(", ")}.` : "";
  console.error(`${configError}${!gymSlug ? " Set GYM_SLUG to the target gym workspace slug." : ""}`);
  process.exit(1);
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

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const localDate = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (localDate) {
    return `${localDate[3]}-${String(localDate[2]).padStart(2, "0")}-${String(localDate[1]).padStart(2, "0")}`;
  }
  return null;
}

function phoneNumber(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (phone.length === 12 && phone.startsWith("91")) phone = phone.slice(2);
  return phone;
}

function amount(value) {
  const parsed = Number(String(value || "").replace(/[₹,\s]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function readWorkbook(fileName) {
  const filePath = path.join(__dirname, fileName);
  try {
    const workbook = XLSX.readFile(filePath, { cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    return sheet ? XLSX.utils.sheet_to_json(sheet, { defval: "" }) : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function mapMember(row, expired = false) {
  const joiningDate = dateOnly(row.joiningDate || row.joining_date) || new Date().toISOString().slice(0, 10);
  const plan = String(row.plan || "Monthly").trim();
  return {
    id: String(row.id || "").trim(),
    name: String(row.name || "").trim(),
    phone: phoneNumber(row.phone),
    plan,
    joining_date: joiningDate,
    expiry_date: dateOnly(row.expiryDate || row.expiry_date) || getExpiryDate(joiningDate, plan),
    plan_fee: amount(row.planFee ?? row.plan_fee),
    fee_received: amount(row.feeReceived ?? row.fee_received),
    payment_method: String(row.paymentMethod || row.payment_method || ""),
    payment_status: String(row.paymentStatus || row.payment_status || "Pending"),
    payment_date: dateOnly(row.paymentDate || row.payment_date),
    transaction_id: String(row.transactionId || row.transaction_id || row.utr || ""),
    payment_completed:
      row.paymentCompleted === true ||
      String(row.paymentCompleted || "").toLowerCase() === "true",
    status: expired ? "Expired" : String(row.status || "Active"),
    photo: String(row.photo || ""),
  };
}

function mapRequest(row) {
  const joiningDate = dateOnly(row.joiningDate || row.joining_date) || new Date().toISOString().slice(0, 10);
  return {
    request_id: String(row.requestId || row.request_id || "").trim(),
    name: String(row.name || "").trim(),
    phone: phoneNumber(row.phone),
    plan: String(row.plan || "Monthly").trim(),
    joining_date: joiningDate,
    photo: String(row.photo || ""),
    status: String(row.status || "Pending"),
    created_at: row.createdAt ? new Date(row.createdAt) : new Date(),
    reviewed_at: row.reviewedAt ? new Date(row.reviewedAt) : null,
  };
}

function sequenceFromId(value, prefix) {
  const match = String(value || "").match(new RegExp(`^${prefix}-(\\d+)$`, "i"));
  return match ? Number(match[1]) : 0;
}

async function upsertRows(connection, table, rows, keyFields) {
  if (!rows.length) return;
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
  const [gyms] = await pool.execute("SELECT id, name FROM gyms WHERE slug = ? LIMIT 1", [gymSlug]);
  if (!gyms.length) throw new Error(`Gym "${gymSlug}" was not found. Create its workspace before importing.`);
  const gym = gyms[0];

  const active = readWorkbook("members.xlsx").map((row) => mapMember(row));
  const expired = readWorkbook("expired_members.xlsx").map((row) => mapMember(row, true));
  const requests = readWorkbook("registration_requests.xlsx").map(mapRequest);
  const members = [...active, ...expired].filter((member) => member.id && member.name && /^\d{10}$/.test(member.phone));
  const validRequests = requests.filter((request) => request.request_id && request.name && /^\d{10}$/.test(request.phone));

  const memberSequence = Math.max(0, ...members.map((member) => sequenceFromId(member.id, "GYM")));
  const requestSequence = Math.max(0, ...validRequests.map((request) => sequenceFromId(request.request_id, "REQ")));
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await upsertRows(
      connection,
      "members",
      members.map((member) => ({ ...member, gym_id: gym.id })),
      ["gym_id", "id"]
    );
    await upsertRows(
      connection,
      "registration_requests",
      validRequests.map((request) => ({ ...request, gym_id: gym.id })),
      ["gym_id", "request_id"]
    );
    await connection.execute(
      `INSERT INTO gym_counters (gym_id, member_sequence, request_sequence)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         member_sequence = GREATEST(member_sequence, ?),
         request_sequence = GREATEST(request_sequence, ?)`,
      [gym.id, memberSequence, requestSequence, memberSequence, requestSequence]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  console.log(`Imported ${members.length} members and ${validRequests.length} registration requests into gym "${gym.name}".`);
  if (members.length !== active.length + expired.length || validRequests.length !== requests.length) {
    console.warn("Some rows were skipped because a required ID, name, or valid 10-digit phone number was missing.");
  }
}

main()
  .catch((error) => {
    console.error("MySQL Excel import failed:", error.message || error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
