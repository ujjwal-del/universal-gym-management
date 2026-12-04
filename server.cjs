require("dotenv").config();

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { isIP } = require("node:net");
const cors = require("cors");
const express = require("express");
const rateLimit = require("express-rate-limit");
const mysql = require("mysql2/promise");
const nodemailer = require("nodemailer");
const XLSX = require("xlsx");

const scrypt = promisify(crypto.scrypt);
const PASSWORD_KEY_LENGTH = 64;
const PASSWORD_SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const ACCESS_TOKEN_TTL_MS = 20 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PLAN_MONTHS = {
  Monthly: 1,
  Quarterly: 3,
  "Half Year": 6,
  Yearly: 12,
};
const GYM_SUBSCRIPTION_PLANS = ["standard", "biometric"];
const BIOMETRIC_MONTHLY_PRICE = 300;
const SUBSCRIPTION_TRIAL_DAYS = 7;
const SUBSCRIPTION_GRACE_DAYS = 7;
const DEVICE_TYPES = ["face", "fingerprint", "face_fingerprint"];
const DEVICE_PROTOCOLS = ["http", "https", "tcp"];
const GENDER_OPTIONS = ["Male", "Female"];
const PAYMENT_METHODS = ["UPI", "Cash"];

const MEMBER_FIELDS = {
  name: "name",
  phone: "phone",
  email: "email",
  gender: "gender",
  plan: "plan",
  joiningDate: "joining_date",
  expiryDate: "expiry_date",
  planFee: "plan_fee",
  feeReceived: "fee_received",
  paymentMethod: "payment_method",
  paymentStatus: "payment_status",
  paymentDate: "payment_date",
  transactionId: "transaction_id",
  paymentCompleted: "payment_completed",
  status: "status",
  photo: "photo",
};

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function parseDatabaseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(`${String(value).replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getSubscriptionState(gym, now = new Date()) {
  let status = gym.subscription_status || "trialing";
  const anchor = status === "trialing"
    ? parseDatabaseDate(gym.trial_ends_at)
    : parseDatabaseDate(gym.subscription_period_end);
  const terminalStatus = status === "cancelled" || status === "suspended";
  let locked = terminalStatus;
  if (!terminalStatus && anchor && anchor <= now) {
    const graceEndsAt = new Date(anchor.getTime() + SUBSCRIPTION_GRACE_DAYS * 24 * 60 * 60 * 1000);
    status = graceEndsAt <= now ? "suspended" : "past_due";
    locked = status === "suspended";
  } else if (status === "past_due") {
    const graceEndsAt = anchor
      ? new Date(anchor.getTime() + SUBSCRIPTION_GRACE_DAYS * 24 * 60 * 60 * 1000)
      : now;
    locked = graceEndsAt <= now;
    if (locked) status = "suspended";
  }
  return {
    status,
    locked,
    periodEnd: gym.subscription_status === "trialing"
      ? gym.trial_ends_at || null
      : gym.subscription_period_end || null,
  };
}

function nextSubscriptionPeriod(startValue) {
  const start = parseDatabaseDate(startValue) || new Date();
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return {
    start: start.toISOString().slice(0, 10),
    end: next.toISOString().slice(0, 10),
  };
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function getExpiryDate(joiningDate, plan) {
  if (!isValidDate(joiningDate)) return null;

  const [year, month, day] = joiningDate.split("-").map(Number);
  const months = PLAN_MONTHS[plan];
  if (!months || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const targetMonthIndex = month - 1 + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = targetMonthIndex % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const expiryDay = Math.min(day, lastDay);

  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(expiryDay).padStart(2, "0")}`;
}

function toMember(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email || "",
    gender: row.gender || "",
    plan: row.plan,
    joiningDate: row.joining_date,
    expiryDate: row.expiry_date || "",
    planFee: Number(row.plan_fee) || 0,
    feeReceived: Number(row.fee_received) || 0,
    paymentMethod: row.payment_method || "",
    paymentStatus: row.payment_status || "Pending",
    paymentDate: row.payment_date || "",
    transactionId: row.transaction_id || "",
    paymentCompleted: Boolean(row.payment_completed),
    status: row.status || "Active",
    photo: row.photo || "",
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function buildMemberInvoice({ gym, member }) {
  const gymName = String(gym?.name || "Gym");
  const invoiceNumber = `INV-${slugify(gymName).toUpperCase()}-${member.id}`;
  const planFee = Number(member.planFee) || 0;
  const amountPaid = Number(member.feeReceived) || 0;
  const balanceDue = Math.max(planFee - amountPaid, 0);
  const formatCurrency = (amount) => `₹${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };
  const issuedDate = formatDate(member.paymentDate || member.joiningDate);
  const rows = [
    ["Member ID", member.id],
    ["Member", member.name],
    ["Email", member.email],
    ["Phone", member.phone],
    ["Membership plan", member.plan],
    ["Membership period", `${formatDate(member.joiningDate)} - ${formatDate(member.expiryDate)}`],
    ["Payment method", member.paymentMethod || "Pending"],
    ["Payment status", member.paymentStatus || "Pending"],
    ["Plan fee", formatCurrency(planFee)],
    ["Amount received", formatCurrency(amountPaid)],
    ["Balance due", formatCurrency(balanceDue)],
  ];
  const htmlRows = rows.map(([label, value]) => `
    <tr>
      <td style="padding:12px 14px;border-bottom:1px solid #e5e7eb;color:#475569;">${escapeHtml(label)}</td>
      <td style="padding:12px 14px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600;color:#0f172a;">${escapeHtml(value || "—")}</td>
    </tr>`).join("");
  const text = [
    gymName,
    `INVOICE ${invoiceNumber}`,
    `Issued: ${issuedDate}`,
    ...rows.map(([label, value]) => `${label}: ${value || "—"}`),
    `Contact: ${gym.contact_email || "Please contact the gym directly."}`,
  ].join("\n");
  const gymContact = [gym.contact_phone, gym.contact_email, gym.address]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" · ");

  return {
    invoiceNumber,
    subject: `Membership invoice ${invoiceNumber} | ${gymName}`,
    text,
    html: `<!doctype html>
      <html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="padding:24px 28px;background:#0f172a;color:#ffffff;">
            <div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#c4b5fd;">Membership invoice</div>
            <h1 style="margin:8px 0 4px;font-size:24px;">${escapeHtml(gymName)}</h1>
            <div style="font-size:13px;color:#cbd5e1;">Invoice ${escapeHtml(invoiceNumber)} · ${escapeHtml(issuedDate)}</div>
          </div>
          <div style="padding:24px 28px;">
            <p style="margin:0 0 18px;font-size:15px;">Hello ${escapeHtml(member.name)}, thank you for joining ${escapeHtml(gymName)}. Your membership and payment details are below.</p>
            <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;">${htmlRows}</table>
            <p style="margin:20px 0 0;font-size:12px;color:#64748b;">This email is your membership invoice and payment confirmation. Please retain it for your records.</p>
          </div>
          <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">${gymContact || escapeHtml(gymName)}</div>
        </div>
      </body></html>`,
  };
}

async function sendMemberInvoice({ member, gym, env = process.env, transporter } = {}) {
  if (!member?.email) return { status: "skipped", reason: "missing_email" };

  const host = String(env.SMTP_HOST || "").trim();
  const port = Number(env.SMTP_PORT);
  const from = String(env.SMTP_FROM || "").trim();
  const username = String(env.SMTP_USER || "").trim();
  const password = String(env.SMTP_PASSWORD || "");
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from || Boolean(username) !== Boolean(password)) {
    return { status: "not_configured", reason: "smtp_not_configured" };
  }

  const invoice = buildMemberInvoice({ gym, member });
  try {
    const mailer = transporter || nodemailer.createTransport({
      host,
      port,
      secure: String(env.SMTP_SECURE || "").toLowerCase() === "true" || port === 465,
      ...(username ? { auth: { user: username, pass: password } } : {}),
    });
    await mailer.sendMail({
      from,
      to: member.email,
      replyTo: gym?.contact_email || undefined,
      subject: invoice.subject,
      text: invoice.text,
      html: invoice.html,
    });
    return { status: "sent", recipient: member.email, invoiceNumber: invoice.invoiceNumber };
  } catch (error) {
    console.error("INVOICE_EMAIL_DELIVERY_FAILED:", error.code || error.name || "SMTP_ERROR");
    return { status: "failed", reason: "smtp_delivery_failed" };
  }
}

function toRequest(row) {
  return {
    requestId: row.request_id,
    name: row.name,
    phone: row.phone,
    plan: row.plan,
    joiningDate: row.joining_date,
    photo: row.photo || "",
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || "",
  };
}

function toDbMember(payload, partial = false) {
  const result = {};
  for (const [inputField, dbField] of Object.entries(MEMBER_FIELDS)) {
    if (Object.prototype.hasOwnProperty.call(payload, inputField)) {
      result[dbField] = payload[inputField];
    }
  }

  if (Object.prototype.hasOwnProperty.call(result, "phone")) {
    result.phone = String(result.phone || "").replace(/\D/g, "");
  }
  if (Object.prototype.hasOwnProperty.call(result, "email")) {
    result.email = String(result.email || "").trim().toLowerCase();
    if (result.email && (result.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email))) {
      throw new Error("Enter a valid member email address.");
    }
  }
  if (Object.prototype.hasOwnProperty.call(result, "gender")) {
    result.gender = String(result.gender || "").trim();
    if (result.gender && !GENDER_OPTIONS.includes(result.gender)) {
      throw new Error("Choose Male or Female for member gender.");
    }
  }
  if (!partial && result.payment_method && !PAYMENT_METHODS.includes(result.payment_method)) {
    throw new Error("Choose UPI or Cash as the payment method.");
  }
  if (!partial && result.payment_status && !["Paid", "Partial", "Pending"].includes(result.payment_status)) {
    throw new Error("Choose Paid, Partial, or Pending as the payment status.");
  }
  if (!partial && ["Paid", "Partial"].includes(result.payment_status) && !PAYMENT_METHODS.includes(result.payment_method)) {
    throw new Error("Choose UPI or Cash for a received payment.");
  }
  for (const field of ["plan_fee", "fee_received"]) {
    if (Object.prototype.hasOwnProperty.call(result, field)) {
      const amount = Number(result[field]);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new Error("Payment amounts must be valid non-negative numbers.");
      }
      result[field] = amount;
    }
  }
  if (Object.prototype.hasOwnProperty.call(result, "payment_completed")) {
    result.payment_completed =
      result.payment_completed === true ||
      String(result.payment_completed).toLowerCase() === "true";
  }
  for (const field of ["joining_date", "expiry_date", "payment_date"]) {
    if (Object.prototype.hasOwnProperty.call(result, field)) {
      result[field] = result[field] ? String(result[field]) : null;
      if (result[field] && !isValidDate(result[field])) {
        throw new Error("Dates must use the YYYY-MM-DD format.");
      }
    }
  }

  if (!partial || Object.prototype.hasOwnProperty.call(result, "name")) {
    result.name = String(result.name || "").trim();
    if (!result.name) throw new Error("Member name is required.");
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, "phone")) {
    result.phone = String(result.phone || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(result.phone)) {
      throw new Error("A valid 10-digit phone number is required.");
    }
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, "plan")) {
    if (!PLAN_MONTHS[result.plan]) throw new Error("Select a valid membership plan.");
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, "joining_date")) {
    if (!result.joining_date) result.joining_date = new Date().toISOString().slice(0, 10);
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, "expiry_date")) {
    if (!result.expiry_date) {
      result.expiry_date = getExpiryDate(result.joining_date, result.plan);
    }
  }
  if (!partial && !result.expiry_date) {
    throw new Error("Could not calculate membership expiry. Check the joining date and plan.");
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, "photo")) {
    result.photo = String(result.photo || "");
    if (result.photo.length > 30000) {
      throw new Error("Member photo is too large.");
    }
  }

  return result;
}

function validateConfiguration(env) {
  const missing = [];
  for (const key of ["MYSQL_HOST", "MYSQL_USER", "MYSQL_DATABASE"]) {
    if (!String(env[key] || "").trim()) missing.push(key);
  }
  return missing;
}

function validateGymProfile(payload) {
  const name = String(payload.name || "").trim();
  const contactPhone = String(payload.contactPhone || "").trim();
  const contactEmail = String(payload.contactEmail || "").trim().toLowerCase();
  const address = String(payload.address || "").trim();
  const timezone = String(payload.timezone || "Asia/Kolkata").trim();

  if (name.length < 2 || name.length > 100) {
    throw new Error("Gym name must be between 2 and 100 characters.");
  }
  if (contactPhone.length > 32) throw new Error("Contact phone must be 32 characters or fewer.");
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new Error("Enter a valid contact email address.");
  }
  if (address.length > 500) throw new Error("Gym address must be 500 characters or fewer.");
  if (!timezone || timezone.length > 64) throw new Error("Choose a valid time zone.");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new Error("Choose a valid time zone.");
  }
  return { name, contactPhone, contactEmail, address, timezone };
}

function isValidDeviceHost(host) {
  const value = String(host || "").trim();
  if (isIP(value)) return true;
  if (value.length > 253) return false;
  return /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)(?:\.(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?))*\.?$/i.test(value);
}

function validateDeviceInput(payload) {
  const name = String(payload.name || "").trim();
  const deviceType = String(payload.deviceType || "");
  const manufacturer = String(payload.manufacturer || "").trim();
  const model = String(payload.model || "").trim();
  const host = String(payload.host || "").trim();
  const port = Number(payload.port);
  const protocol = String(payload.protocol || "https");
  const username = String(payload.username || "").trim();
  const secret = String(payload.secret || "");

  if (name.length < 2 || name.length > 100) throw new Error("Device name must be between 2 and 100 characters.");
  if (!DEVICE_TYPES.includes(deviceType)) throw new Error("Choose a supported face or fingerprint device type.");
  if (manufacturer.length > 100 || model.length > 100) throw new Error("Manufacturer and model must be 100 characters or fewer.");
  if (!isValidDeviceHost(host)) throw new Error("Enter a valid host name or IP address without a URL path.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Device port must be between 1 and 65535.");
  if (!DEVICE_PROTOCOLS.includes(protocol)) throw new Error("Choose HTTP, HTTPS, or TCP for the device protocol.");
  if (username.length > 254 || secret.length > 4096) throw new Error("Device credentials exceed the allowed length.");

  return {
    name,
    deviceType,
    manufacturer,
    model,
    host,
    port,
    protocol,
    username,
    secret,
    enabled: payload.enabled === true || payload.enabled === "true",
    clearSecret: payload.clearSecret === true,
  };
}

function encryptDeviceSecret(secret, env = process.env) {
  const key = Buffer.from(String(env.DEVICE_ENCRYPTION_KEY || ""), "hex");
  if (key.length !== 32) {
    throw new Error("Device credential encryption is not configured. Set a 64-character hexadecimal DEVICE_ENCRYPTION_KEY.");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

function toDevice(row) {
  return {
    id: row.id,
    name: row.name,
    deviceType: row.device_type,
    manufacturer: row.manufacturer,
    model: row.model,
    host: row.host,
    port: Number(row.port),
    protocol: row.protocol,
    username: row.username,
    hasCredentials: Boolean(row.secret_ciphertext),
    enabled: Boolean(row.enabled),
    connectionStatus: "unverified",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadPlatformGyms(pool, gymId) {
  const where = gymId ? "WHERE g.id = ?" : "";
  const [gyms] = await pool.execute(
    `SELECT g.id, g.name, g.slug, g.contact_phone, g.contact_email, g.address, g.timezone,
            g.subscription_plan, g.subscription_status, g.standard_monthly_price,
            g.trial_ends_at, g.subscription_period_end, g.created_at,
            (SELECT COUNT(*) FROM members m WHERE m.gym_id = g.id) AS member_count,
            (SELECT u.email
             FROM gym_memberships gm
             JOIN users u ON u.id = gm.user_id
             WHERE gm.gym_id = g.id AND gm.role = 'owner'
             ORDER BY gm.created_at ASC LIMIT 1) AS owner_email
     FROM gyms g
     ${where}
     ORDER BY g.created_at DESC`,
    gymId ? [gymId] : []
  );
  return gyms.map((gym) => ({ ...gym, member_count: Number(gym.member_count) }));
}

function safeExcelText(value) {
  const text = value == null ? "" : String(value);
  return /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function excelBuffer(sheets) {
  const workbook = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), name);
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

function sendExcel(res, fileName, sheets) {
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  return res.send(excelBuffer(sheets));
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest();
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derivedKey = await scrypt(password, salt, PASSWORD_KEY_LENGTH, PASSWORD_SCRYPT_OPTIONS);
  return `scrypt$16384$8$1$${salt.toString("base64")}$${derivedKey.toString("base64")}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, n, r, p, saltValue, keyValue] = String(storedHash || "").split("$");
  if (algorithm !== "scrypt" || n !== "16384" || r !== "8" || p !== "1" || !saltValue || !keyValue) {
    return false;
  }
  const salt = Buffer.from(saltValue, "base64");
  const expected = Buffer.from(keyValue, "base64");
  if (salt.length !== 16 || expected.length !== PASSWORD_KEY_LENGTH) return false;
  const actual = await scrypt(password, salt, expected.length, PASSWORD_SCRYPT_OPTIONS);
  return crypto.timingSafeEqual(actual, expected);
}

function route(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

async function withTransaction(pool, handler) {
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const result = await handler(connection);
    await connection.commit();
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("MYSQL TRANSACTION ROLLBACK ERROR:", rollbackError);
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function createSession(database, userId) {
  const accessToken = crypto.randomBytes(32).toString("hex");
  const refreshToken = crypto.randomBytes(48).toString("hex");
  const now = Date.now();
  const accessExpiresAt = new Date(now + ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS);
  const sessionId = crypto.randomUUID();

  await database.execute(
    `INSERT INTO user_sessions
       (id, access_token_hash, refresh_token_hash, user_id, expires_at, refresh_expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [sessionId, hashToken(accessToken), hashToken(refreshToken), userId, accessExpiresAt, refreshExpiresAt]
  );
  return { token: accessToken, refreshToken };
}

async function allocateTenantId(connection, gymId, sequenceColumn, prefix) {
  if (!["member_sequence", "request_sequence"].includes(sequenceColumn)) {
    throw new Error("Invalid gym ID sequence.");
  }
  await connection.execute(
    "INSERT IGNORE INTO gym_counters (gym_id, member_sequence, request_sequence) VALUES (?, 0, 0)",
    [gymId]
  );
  const [rows] = await connection.execute(
    `SELECT ${sequenceColumn} AS sequence_value FROM gym_counters WHERE gym_id = ? FOR UPDATE`,
    [gymId]
  );
  if (!rows.length) throw new Error("Could not load the gym ID counter.");
  const nextValue = Number(rows[0].sequence_value) + 1;
  await connection.execute(
    `UPDATE gym_counters SET ${sequenceColumn} = ? WHERE gym_id = ?`,
    [nextValue, gymId]
  );
  return `${prefix}-${String(nextValue).padStart(5, "0")}`;
}

function insertStatement(table, values) {
  const fields = Object.keys(values);
  const columns = fields.map((field) => `\`${field}\``).join(", ");
  const placeholders = fields.map(() => "?").join(", ");
  return {
    sql: `INSERT INTO \`${table}\` (${columns}) VALUES (${placeholders})`,
    values: fields.map((field) => values[field]),
  };
}

function isDuplicateEntry(error) {
  return error && error.code === "ER_DUP_ENTRY";
}

function createApp({
  pool,
  sendInvoice = sendMemberInvoice,
  allowedOrigins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
  ],
}) {
  if (!pool || typeof pool.execute !== "function") {
    throw new Error("A MySQL connection pool is required.");
  }

  const app = express();
  app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error("Origin is not allowed by CORS."));
      },
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Gym-Id"],
    })
  );
  app.use(express.json({ limit: "1mb" }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
  const requireAuth = route(async (req, res, next) => {
    const token = String(req.headers.authorization || "")
      .replace(/^Bearer\s+/i, "")
      .trim();
    if (!token) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const [sessions] = await pool.execute(
      `SELECT s.id AS session_id, u.id AS user_id, u.email
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.access_token_hash = ?
         AND s.expires_at > UTC_TIMESTAMP(3)
         AND s.revoked_at IS NULL
       LIMIT 1`,
      [hashToken(token)]
    );
    if (!sessions.length) {
      return res.status(401).json({ success: false, error: "Session expired. Please sign in again." });
    }

    const user = sessions[0];
    const [platformAdmins] = await pool.execute(
      "SELECT user_id FROM platform_admins WHERE user_id = ? LIMIT 1",
      [user.user_id]
    );
    const isPlatformAdmin = platformAdmins.length > 0;
    const [memberships] = await pool.execute(
      `SELECT gm.gym_id, gm.role, gm.created_at,
              g.name, g.slug, g.contact_phone, g.contact_email, g.address, g.timezone,
              g.subscription_plan, g.subscription_status, g.standard_monthly_price,
              g.trial_ends_at, g.subscription_period_end
       FROM gym_memberships gm
       JOIN gyms g ON g.id = gm.gym_id
       WHERE gm.user_id = ?
       ORDER BY gm.created_at ASC`,
      [user.user_id]
    );
    if (!memberships.length && !isPlatformAdmin) {
      return res.status(403).json({ success: false, error: "Your account is not connected to a gym." });
    }

    const requestedGymId = String(req.headers["x-gym-id"] || "");
    const membership = requestedGymId
      ? memberships.find((item) => item.gym_id === requestedGymId)
      : memberships[0] || null;
    if (requestedGymId && !membership) {
      return res.status(403).json({ success: false, error: "You do not have access to this gym." });
    }

    req.sessionId = user.session_id;
    req.user = { id: user.user_id, email: user.email };
    req.isPlatformAdmin = isPlatformAdmin;
    req.membership = membership;
    req.gym = membership ? {
      id: membership.gym_id,
      name: membership.name,
      slug: membership.slug,
      contact_phone: membership.contact_phone,
      contact_email: membership.contact_email,
      address: membership.address,
      timezone: membership.timezone,
      subscription_plan: membership.subscription_plan,
      subscription_status: getSubscriptionState(membership).status,
      subscription_locked: getSubscriptionState(membership).locked,
      standard_monthly_price: Number(membership.standard_monthly_price) || 0,
      trial_ends_at: membership.trial_ends_at || null,
      subscription_period_end: membership.subscription_period_end || null,
    } : null;
    req.gymId = membership?.gym_id || null;
    return next();
  });

  function requireGymMembership(req, res, next) {
    if (!req.membership) {
      return res.status(403).json({ success: false, error: "This operation requires gym membership." });
    }
    return next();
  }

  function requireGymSubscription(req, res, next) {
    if (req.gym?.subscription_locked) {
      return res.status(402).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        error: "Gym access is paused until the subscription payment is verified.",
      });
    }
    return next();
  }

  const requireGymAuth = [requireAuth, requireGymMembership, requireGymSubscription];

  function requireOwner(req, res, next) {
    if (req.membership.role !== "owner") {
      return res.status(403).json({ success: false, error: "Only the gym owner can change these settings." });
    }
    return next();
  }

  function requirePlatformAdmin(req, res, next) {
    if (!req.isPlatformAdmin) {
      return res.status(403).json({ success: false, error: "Platform administrator access required." });
    }
    return next();
  }

  app.get(
    "/api/health",
    route(async (_req, res) => {
      try {
        await pool.execute("SELECT 1");
        return res.json({ success: true, status: "ok" });
      } catch (error) {
        console.error("MYSQL HEALTH CHECK ERROR:", error);
        return res.status(503).json({
          success: false,
          status: "database_unavailable",
          error: "The MySQL database is not ready. Apply mysql-schema.sql and check server configuration.",
        });
      }
    })
  );
  app.get("/api/test", (_req, res) => res.json({ success: true, message: "Gym server is working." }));

  app.post(
    "/api/signup",
    authLimiter,
    (_req, res) => res.status(403).json({
      success: false,
      error: "Gym workspaces and owner accounts are created by a platform administrator.",
    })
  );

  app.post(
    "/api/login",
    authLimiter,
    route(async (req, res) => {
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      if (!email || !password) {
        return res.status(400).json({ success: false, error: "Email and password are required." });
      }

      const [users] = await pool.execute(
        "SELECT id, email, password_hash FROM users WHERE email = ? LIMIT 1",
        [email]
      );
      if (!users.length || !(await verifyPassword(password, users[0].password_hash))) {
        return res.status(401).json({ success: false, error: "Invalid email or password." });
      }
      const user = users[0];
      const [platformAdmins] = await pool.execute(
        "SELECT user_id FROM platform_admins WHERE user_id = ? LIMIT 1",
        [user.id]
      );
      const isPlatformAdmin = platformAdmins.length > 0;
      const [memberships] = await pool.execute(
        `SELECT gm.role, g.id, g.name, g.slug, g.contact_phone, g.contact_email, g.address, g.timezone,
                g.subscription_plan, g.subscription_status, g.standard_monthly_price,
                g.trial_ends_at, g.subscription_period_end
         FROM gym_memberships gm
         JOIN gyms g ON g.id = gm.gym_id
         WHERE gm.user_id = ?
         ORDER BY gm.created_at ASC`,
        [user.id]
      );
      if (!memberships.length && !isPlatformAdmin) {
        return res.status(403).json({ success: false, error: "This account does not belong to a gym workspace." });
      }

      const session = await createSession(pool, user.id);
      return res.json({
        success: true,
        ...session,
        user: { id: user.id, email: user.email },
        gym: memberships[0] ? {
          ...memberships[0],
          subscription_status: getSubscriptionState(memberships[0]).status,
          subscription_locked: getSubscriptionState(memberships[0]).locked,
          standard_monthly_price: Number(memberships[0].standard_monthly_price) || 0,
        } : null,
        role: isPlatformAdmin ? "platform_admin" : memberships[0].role,
        isPlatformAdmin,
      });
    })
  );

  app.post(
    "/api/refresh",
    authLimiter,
    route(async (req, res) => {
      const refreshToken = String(req.body?.refreshToken || "");
      if (!refreshToken) {
        return res.status(400).json({ success: false, error: "Refresh token is required." });
      }

      const [sessions] = await pool.execute(
        `SELECT id FROM user_sessions
         WHERE refresh_token_hash = ?
           AND refresh_expires_at > UTC_TIMESTAMP(3)
           AND revoked_at IS NULL
         LIMIT 1`,
        [hashToken(refreshToken)]
      );
      if (!sessions.length) {
        return res.status(401).json({ success: false, error: "Session expired. Please sign in again." });
      }

      const accessToken = crypto.randomBytes(32).toString("hex");
      const nextRefreshToken = crypto.randomBytes(48).toString("hex");
      const [result] = await pool.execute(
        `UPDATE user_sessions
         SET access_token_hash = ?, refresh_token_hash = ?, expires_at = ?, refresh_expires_at = ?
         WHERE id = ? AND refresh_token_hash = ? AND revoked_at IS NULL`,
        [
          hashToken(accessToken),
          hashToken(nextRefreshToken),
          new Date(Date.now() + ACCESS_TOKEN_TTL_MS),
          new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
          sessions[0].id,
          hashToken(refreshToken),
        ]
      );
      if (!result.affectedRows) {
        return res.status(401).json({ success: false, error: "Session expired. Please sign in again." });
      }
      return res.json({ success: true, token: accessToken, refreshToken: nextRefreshToken });
    })
  );

  app.get("/api/auth/check", requireAuth, (req, res) =>
    res.json({
      success: true,
      authenticated: true,
      user: req.user,
      gym: req.gym,
      role: req.isPlatformAdmin ? "platform_admin" : req.membership.role,
      isPlatformAdmin: req.isPlatformAdmin,
    })
  );

  app.post(
    "/api/logout",
    requireAuth,
    route(async (req, res) => {
      await pool.execute(
        "UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND revoked_at IS NULL",
        [req.sessionId]
      );
      return res.json({ success: true });
    })
  );

  app.post(
    "/api/platform/gyms",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      let profile;
      try {
        profile = validateGymProfile({ ...req.body, name: req.body?.gymName });
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      const subscriptionPlan = String(req.body?.subscriptionPlan || "standard");
      const standardMonthlyPrice = Number(req.body?.standardMonthlyPrice ?? 0);
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      if (!GYM_SUBSCRIPTION_PLANS.includes(subscriptionPlan)) {
        return res.status(400).json({ success: false, error: "Choose a valid subscription plan." });
      }
      if (!Number.isFinite(standardMonthlyPrice) || standardMonthlyPrice < 0 || standardMonthlyPrice > 1000000) {
        return res.status(400).json({ success: false, error: "Standard monthly price must be between ₹0 and ₹10,00,000." });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, error: "Enter a valid gym owner email address." });
      }
      if (password.length < 12) {
        return res.status(400).json({ success: false, error: "Gym owner password must be at least 12 characters." });
      }

      const ownerId = crypto.randomUUID();
      const gymId = crypto.randomUUID();
      const slug = `${slugify(profile.name) || "gym"}-${ownerId.replace(/-/g, "").slice(0, 8)}`;
      const passwordHash = await hashPassword(password);
      try {
        await withTransaction(pool, async (connection) => {
          await connection.execute(
            "INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)",
            [ownerId, email, passwordHash]
          );
          await connection.execute(
            `INSERT INTO gyms
               (id, name, slug, contact_phone, contact_email, address, timezone, subscription_plan, subscription_status, standard_monthly_price, trial_ends_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'trialing', ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${SUBSCRIPTION_TRIAL_DAYS} DAY))`,
            [
              gymId,
              profile.name,
              slug,
              profile.contactPhone,
              profile.contactEmail,
              profile.address,
              profile.timezone,
              subscriptionPlan,
              standardMonthlyPrice,
            ]
          );
          await connection.execute(
            "INSERT INTO gym_memberships (user_id, gym_id, role) VALUES (?, ?, 'owner')",
            [ownerId, gymId]
          );
          await connection.execute(
            "INSERT INTO gym_counters (gym_id, member_sequence, request_sequence) VALUES (?, 0, 0)",
            [gymId]
          );
        });
      } catch (error) {
        if (isDuplicateEntry(error)) {
          return res.status(409).json({ success: false, error: "An account with this email already exists." });
        }
        throw error;
      }

      return res.status(201).json({
        success: true,
        gym: {
          id: gymId,
          name: profile.name,
          slug,
          contact_phone: profile.contactPhone,
          contact_email: profile.contactEmail,
          address: profile.address,
          timezone: profile.timezone,
          subscription_plan: subscriptionPlan,
          subscription_status: "trialing",
          standard_monthly_price: standardMonthlyPrice,
          trial_ends_at: null,
          subscription_period_end: null,
          owner_email: email,
          member_count: 0,
        },
      });
    })
  );

  app.get(
    "/api/platform/gyms",
    [requireAuth, requirePlatformAdmin],
    route(async (_req, res) => {
      return res.json({ success: true, gyms: await loadPlatformGyms(pool) });
    })
  );

  app.get(
    "/api/billing/current",
    [requireAuth, requireGymMembership, requireOwner],
    route(async (req, res) => {
      const [invoices] = await pool.execute(
        `SELECT id, plan, amount, currency, period_start, period_end, status,
                payment_reference, created_at, paid_at
         FROM gym_subscription_invoices
         WHERE gym_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.gymId]
      );
      return res.json({
        success: true,
        gym: req.gym,
        invoices,
        paymentInstructions: process.env.SUBSCRIPTION_PAYMENT_INSTRUCTIONS || "",
      });
    })
  );

  app.post(
    "/api/billing/invoices",
    [requireAuth, requireGymMembership, requireOwner],
    route(async (req, res) => {
      const result = await withTransaction(pool, async (connection) => {
        const [gyms] = await connection.execute(
          `SELECT id, subscription_plan, subscription_status, standard_monthly_price,
                  trial_ends_at, subscription_period_end
           FROM gyms WHERE id = ? FOR UPDATE`,
          [req.gymId]
        );
        if (!gyms.length) return { notFound: true };
        const gym = gyms[0];
        const [openInvoices] = await connection.execute(
          `SELECT id FROM gym_subscription_invoices
           WHERE gym_id = ? AND status IN ('awaiting_payment', 'payment_submitted')
           ORDER BY created_at DESC LIMIT 1`,
          [req.gymId]
        );
        if (openInvoices.length) return { existingInvoiceId: openInvoices[0].id };

        const amount = gym.subscription_plan === "biometric"
          ? BIOMETRIC_MONTHLY_PRICE
          : Number(gym.standard_monthly_price) || 0;
        if (amount <= 0) return { priceNotSet: true };

        const now = new Date();
        const candidates = [
          parseDatabaseDate(gym.subscription_period_end),
          gym.subscription_status === "trialing" ? parseDatabaseDate(gym.trial_ends_at) : null,
        ].filter((date) => date && date > now);
        const periodStart = candidates.length
          ? candidates.reduce((latest, value) => value > latest ? value : latest)
          : now;
        const period = nextSubscriptionPeriod(periodStart);
        const invoiceId = crypto.randomUUID();
        await connection.execute(
          `INSERT INTO gym_subscription_invoices
             (id, gym_id, plan, amount, period_start, period_end, status)
           VALUES (?, ?, ?, ?, ?, ?, 'awaiting_payment')`,
          [invoiceId, req.gymId, gym.subscription_plan, amount, period.start, period.end]
        );
        const [rows] = await connection.execute(
          `SELECT id, plan, amount, currency, period_start, period_end, status,
                  payment_reference, created_at, paid_at
           FROM gym_subscription_invoices WHERE id = ?`,
          [invoiceId]
        );
        return { invoice: rows[0] };
      });
      if (result.notFound) return res.status(404).json({ success: false, error: "Gym workspace not found." });
      if (result.priceNotSet) {
        return res.status(409).json({ success: false, error: "The Standard monthly price has not been configured. Contact support." });
      }
      if (result.existingInvoiceId) {
        return res.status(409).json({ success: false, invoiceId: result.existingInvoiceId, error: "An unpaid subscription invoice already exists." });
      }
      return res.status(201).json({ success: true, invoice: result.invoice });
    })
  );

  app.post(
    "/api/billing/invoices/:id/payment",
    [requireAuth, requireGymMembership, requireOwner],
    route(async (req, res) => {
      const reference = String(req.body?.paymentReference || "").trim();
      if (reference.length < 3 || reference.length > 120) {
        return res.status(400).json({ success: false, error: "Enter a payment reference between 3 and 120 characters." });
      }
      const [updated] = await pool.execute(
        `UPDATE gym_subscription_invoices
         SET payment_reference = ?, status = 'payment_submitted'
         WHERE id = ? AND gym_id = ? AND status = 'awaiting_payment'`,
        [reference, req.params.id, req.gymId]
      );
      if (!updated.affectedRows) {
        return res.status(404).json({ success: false, error: "Unpaid invoice not found." });
      }
      return res.json({ success: true });
    })
  );

  app.get(
    "/api/platform/billing/invoices",
    [requireAuth, requirePlatformAdmin],
    route(async (_req, res) => {
      const [invoices] = await pool.execute(
        `SELECT i.id, i.gym_id, g.name AS gym_name, g.slug, i.plan, i.amount, i.currency,
                i.period_start, i.period_end, i.status, i.payment_reference, i.created_at, i.paid_at
         FROM gym_subscription_invoices i
         JOIN gyms g ON g.id = i.gym_id
         ORDER BY CASE i.status WHEN 'payment_submitted' THEN 0 WHEN 'awaiting_payment' THEN 1 ELSE 2 END,
                  i.created_at DESC
         LIMIT 500`
      );
      return res.json({ success: true, invoices });
    })
  );

  app.post(
    "/api/platform/billing/invoices/:id/review",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      if (typeof req.body?.approved !== "boolean") {
        return res.status(400).json({ success: false, error: "Choose whether to approve or reject this payment." });
      }
      const reviewResult = await withTransaction(pool, async (connection) => {
        const [invoices] = await connection.execute(
          `SELECT id, gym_id, period_end, status FROM gym_subscription_invoices
           WHERE id = ? FOR UPDATE`,
          [req.params.id]
        );
        if (!invoices.length) return { notFound: true };
        const invoice = invoices[0];
        if (!["awaiting_payment", "payment_submitted"].includes(invoice.status)) {
          return { alreadyReviewed: true };
        }
        if (req.body.approved) {
          await connection.execute(
            `UPDATE gym_subscription_invoices
             SET status = 'paid', paid_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
            [invoice.id]
          );
          await connection.execute(
            `UPDATE gyms
             SET subscription_status = 'active',
                 subscription_period_end = CONCAT(?, ' 00:00:00.000')
             WHERE id = ?`,
            [invoice.period_end, invoice.gym_id]
          );
        } else {
          await connection.execute(
            "UPDATE gym_subscription_invoices SET status = 'rejected' WHERE id = ?",
            [invoice.id]
          );
        }
        return { success: true };
      });
      if (reviewResult.notFound) return res.status(404).json({ success: false, error: "Subscription invoice not found." });
      if (reviewResult.alreadyReviewed) {
        return res.status(409).json({ success: false, error: "This invoice has already been reviewed." });
      }
      return res.json({ success: true });
    })
  );

  app.put(
    "/api/platform/gyms/:id",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      let profile;
      try {
        profile = validateGymProfile(req.body || {});
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      const subscriptionPlan = String(req.body?.subscriptionPlan || "");
      const subscriptionStatus = String(req.body?.subscriptionStatus || "");
      const standardMonthlyPrice = Number(req.body?.standardMonthlyPrice ?? 0);
      const allowedStatuses = ["trialing", "active", "past_due", "cancelled", "suspended"];
      if (!GYM_SUBSCRIPTION_PLANS.includes(subscriptionPlan)) {
        return res.status(400).json({ success: false, error: "Choose a valid subscription plan." });
      }
      if (!allowedStatuses.includes(subscriptionStatus)) {
        return res.status(400).json({ success: false, error: "Choose a valid subscription status." });
      }
      if (!Number.isFinite(standardMonthlyPrice) || standardMonthlyPrice < 0 || standardMonthlyPrice > 1000000) {
        return res.status(400).json({ success: false, error: "Standard monthly price must be between ₹0 and ₹10,00,000." });
      }
      const ownerEmail = req.body?.ownerEmail === undefined
        ? null
        : String(req.body.ownerEmail || "").trim().toLowerCase();
      const ownerPassword = String(req.body?.ownerPassword || "");
      if (ownerEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
        return res.status(400).json({ success: false, error: "Enter a valid gym owner email address." });
      }
      if (ownerPassword && ownerPassword.length < 12) {
        return res.status(400).json({ success: false, error: "Gym owner password must be at least 12 characters." });
      }
      if (ownerPassword.length > 256) {
        return res.status(400).json({ success: false, error: "Gym owner password must be 256 characters or fewer." });
      }

      const passwordHash = ownerPassword ? await hashPassword(ownerPassword) : null;
      try {
        await withTransaction(pool, async (connection) => {
          const [current] = await connection.execute("SELECT id FROM gyms WHERE id = ? FOR UPDATE", [req.params.id]);
          if (!current.length) return;
          await connection.execute(
            `UPDATE gyms
             SET name = ?, contact_phone = ?, contact_email = ?, address = ?, timezone = ?,
                 subscription_plan = ?, subscription_status = ?, standard_monthly_price = ?
             WHERE id = ?`,
            [
              profile.name,
              profile.contactPhone,
              profile.contactEmail,
              profile.address,
              profile.timezone,
              subscriptionPlan,
              subscriptionStatus,
              standardMonthlyPrice,
              req.params.id,
            ]
          );
          if (ownerEmail !== null || passwordHash) {
            const [owners] = await connection.execute(
              `SELECT u.id FROM users u
               JOIN gym_memberships gm ON gm.user_id = u.id
               WHERE gm.gym_id = ? AND gm.role = 'owner'
               ORDER BY gm.created_at ASC LIMIT 1 FOR UPDATE`,
              [req.params.id]
            );
            if (!owners.length) {
              if (ownerEmail === null || !passwordHash) {
                const error = new Error("This gym has no owner account. Provide an owner email and a new password to create one.");
                error.code = "OWNER_ACCOUNT_MISSING";
                throw error;
              }
              const ownerId = crypto.randomUUID();
              await connection.execute(
                "INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)",
                [ownerId, ownerEmail, passwordHash]
              );
              await connection.execute(
                "INSERT INTO gym_memberships (user_id, gym_id, role) VALUES (?, ?, 'owner')",
                [ownerId, req.params.id]
              );
            } else if (ownerEmail !== null && passwordHash) {
              await connection.execute(
                "UPDATE users SET email = ?, password_hash = ? WHERE id = ?",
                [ownerEmail, passwordHash, owners[0].id]
              );
            } else if (ownerEmail !== null) {
              await connection.execute("UPDATE users SET email = ? WHERE id = ?", [ownerEmail, owners[0].id]);
            } else {
              await connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, owners[0].id]);
            }
            if (owners.length && passwordHash) {
              await connection.execute(
                "UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
                [owners[0].id]
              );
            }
          }
        });
      } catch (error) {
        if (isDuplicateEntry(error)) {
          return res.status(409).json({ success: false, error: "An account with this email already exists." });
        }
        if (error.code === "OWNER_ACCOUNT_MISSING") {
          return res.status(409).json({ success: false, error: error.message });
        }
        throw error;
      }
      const gyms = await loadPlatformGyms(pool, req.params.id);
      if (!gyms.length) {
        return res.status(404).json({ success: false, error: "Gym workspace not found." });
      }
      return res.json({ success: true, gym: gyms[0] });
    })
  );

  app.get(
    "/api/platform/gyms/:id/devices",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      const [gyms] = await pool.execute("SELECT id FROM gyms WHERE id = ?", [req.params.id]);
      if (!gyms.length) return res.status(404).json({ success: false, error: "Gym workspace not found." });
      const [rows] = await pool.execute(
        `SELECT id, name, device_type, manufacturer, model, host, port, protocol, username,
                secret_ciphertext, enabled, created_at, updated_at
         FROM gym_devices WHERE gym_id = ? ORDER BY created_at DESC`,
        [req.params.id]
      );
      return res.json({ success: true, devices: rows.map(toDevice) });
    })
  );

  app.post(
    "/api/platform/gyms/:id/devices",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      let device;
      try {
        device = validateDeviceInput(req.body || {});
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      const [gyms] = await pool.execute("SELECT id FROM gyms WHERE id = ?", [req.params.id]);
      if (!gyms.length) return res.status(404).json({ success: false, error: "Gym workspace not found." });
      let encryptedSecret = null;
      if (device.secret) {
        try {
          encryptedSecret = encryptDeviceSecret(device.secret);
        } catch (error) {
          return res.status(503).json({ success: false, error: error.message });
        }
      }
      const id = crypto.randomUUID();
      await pool.execute(
        `INSERT INTO gym_devices
          (id, gym_id, name, device_type, manufacturer, model, host, port, protocol, username, secret_ciphertext, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          req.params.id,
          device.name,
          device.deviceType,
          device.manufacturer,
          device.model,
          device.host,
          device.port,
          device.protocol,
          device.username,
          encryptedSecret,
          device.enabled,
        ]
      );
      const [rows] = await pool.execute(
        `SELECT id, name, device_type, manufacturer, model, host, port, protocol, username,
                secret_ciphertext, enabled, created_at, updated_at FROM gym_devices WHERE id = ?`,
        [id]
      );
      return res.status(201).json({ success: true, device: toDevice(rows[0]) });
    })
  );

  app.put(
    "/api/platform/gyms/:id/devices/:deviceId",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      let device;
      try {
        device = validateDeviceInput(req.body || {});
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      const [rows] = await pool.execute(
        "SELECT id, secret_ciphertext FROM gym_devices WHERE id = ? AND gym_id = ?",
        [req.params.deviceId, req.params.id]
      );
      if (!rows.length) return res.status(404).json({ success: false, error: "Device configuration not found." });
      let encryptedSecret = rows[0].secret_ciphertext;
      if (device.clearSecret) {
        encryptedSecret = null;
      } else if (device.secret) {
        try {
          encryptedSecret = encryptDeviceSecret(device.secret);
        } catch (error) {
          return res.status(503).json({ success: false, error: error.message });
        }
      }
      await pool.execute(
        `UPDATE gym_devices
         SET name = ?, device_type = ?, manufacturer = ?, model = ?, host = ?, port = ?, protocol = ?,
             username = ?, secret_ciphertext = ?, enabled = ?
         WHERE id = ? AND gym_id = ?`,
        [
          device.name,
          device.deviceType,
          device.manufacturer,
          device.model,
          device.host,
          device.port,
          device.protocol,
          device.username,
          encryptedSecret,
          device.enabled,
          req.params.deviceId,
          req.params.id,
        ]
      );
      const [updated] = await pool.execute(
        `SELECT id, name, device_type, manufacturer, model, host, port, protocol, username,
                secret_ciphertext, enabled, created_at, updated_at
         FROM gym_devices WHERE id = ? AND gym_id = ?`,
        [req.params.deviceId, req.params.id]
      );
      return res.json({ success: true, device: toDevice(updated[0]) });
    })
  );

  app.delete(
    "/api/platform/gyms/:id/devices/:deviceId",
    [requireAuth, requirePlatformAdmin],
    route(async (req, res) => {
      const [result] = await pool.execute(
        "DELETE FROM gym_devices WHERE id = ? AND gym_id = ?",
        [req.params.deviceId, req.params.id]
      );
      if (!result.affectedRows) return res.status(404).json({ success: false, error: "Device configuration not found." });
      return res.json({ success: true });
    })
  );

  app.get(
    "/api/platform/export.xlsx",
    [requireAuth, requirePlatformAdmin],
    route(async (_req, res) => {
      const gyms = await loadPlatformGyms(pool);
      const rows = gyms.map((gym) => ({
        "Gym name": safeExcelText(gym.name),
        "Owner email": safeExcelText(gym.owner_email),
        "Contact phone": safeExcelText(gym.contact_phone),
        "Contact email": safeExcelText(gym.contact_email),
        Address: safeExcelText(gym.address),
        Timezone: safeExcelText(gym.timezone),
        "Subscription plan": safeExcelText(gym.subscription_plan),
        "Subscription status": safeExcelText(gym.subscription_status),
        "Member count": gym.member_count,
        "Created at": safeExcelText(gym.created_at),
      }));
      return sendExcel(res, "bondtech-gyms.xlsx", [{ name: "Gyms", rows }]);
    })
  );

  app.get(
    "/api/gym/export.xlsx",
    requireGymAuth,
    route(async (req, res) => {
      const [members] = await pool.execute(
        `SELECT id, name, phone, email, gender, plan, joining_date, expiry_date, plan_fee, fee_received,
                payment_method, payment_status, payment_date, transaction_id, payment_completed, status
         FROM members WHERE gym_id = ? ORDER BY created_at DESC`,
        [req.gymId]
      );
      const rows = members.map((member) => ({
        "Member ID": safeExcelText(member.id),
        Name: safeExcelText(member.name),
        Phone: safeExcelText(member.phone),
        Email: safeExcelText(member.email),
        Gender: safeExcelText(member.gender),
        Plan: safeExcelText(member.plan),
        "Joining date": safeExcelText(member.joining_date),
        "Expiry date": safeExcelText(member.expiry_date),
        "Plan fee": Number(member.plan_fee),
        "Fee received": Number(member.fee_received),
        "Payment method": safeExcelText(member.payment_method),
        "Payment status": safeExcelText(member.payment_status),
        "Payment date": safeExcelText(member.payment_date),
        "Transaction ID": safeExcelText(member.transaction_id),
        "Payment completed": Boolean(member.payment_completed) ? "Yes" : "No",
        Status: safeExcelText(member.status),
      }));
      return sendExcel(res, "gym-members.xlsx", [{ name: "Members", rows }]);
    })
  );

  app.get("/api/gym", requireGymAuth, (req, res) =>
    res.json({ success: true, gym: req.gym, role: req.membership.role })
  );

  app.put(
    "/api/gym",
    requireGymAuth,
    requireOwner,
    route(async (req, res) => {
      let profile;
      try {
        profile = validateGymProfile(req.body || {});
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      await pool.execute(
        `UPDATE gyms
         SET name = ?, contact_phone = ?, contact_email = ?, address = ?, timezone = ?
         WHERE id = ?`,
        [
          profile.name,
          profile.contactPhone,
          profile.contactEmail,
          profile.address,
          profile.timezone,
          req.gymId,
        ]
      );
      const [gyms] = await pool.execute(
        `SELECT id, name, slug, contact_phone, contact_email, address, timezone,
                subscription_plan, subscription_status FROM gyms WHERE id = ?`,
        [req.gymId]
      );
      return res.json({ success: true, gym: gyms[0] });
    })
  );

  app.get(
    "/api/members",
    requireGymAuth,
    route(async (req, res) => {
      const [rows] = await pool.execute(
        "SELECT * FROM members WHERE gym_id = ? ORDER BY created_at DESC",
        [req.gymId]
      );
      const today = new Date().toISOString().slice(0, 10);
      return res.json({
        success: true,
        members: rows.map((row) => {
          const member = toMember(row);
          if (member.expiryDate && member.expiryDate < today) member.status = "Expired";
          return member;
        }),
      });
    })
  );

  app.get(
    "/api/expired-members",
    requireGymAuth,
    route(async (req, res) => {
      const today = new Date().toISOString().slice(0, 10);
      const [rows] = await pool.execute(
        `SELECT * FROM members
         WHERE gym_id = ? AND expiry_date IS NOT NULL AND expiry_date < ?
         ORDER BY expiry_date ASC`,
        [req.gymId, today]
      );
      return res.json({ success: true, members: rows.map((row) => ({ ...toMember(row), status: "Expired" })) });
    })
  );

  app.get(
    "/api/next-member-id",
    requireGymAuth,
    route(async (req, res) => {
      const [rows] = await pool.execute(
        "SELECT member_sequence FROM gym_counters WHERE gym_id = ?",
        [req.gymId]
      );
      const id = `GYM-${String(Number(rows[0]?.member_sequence || 0) + 1).padStart(5, "0")}`;
      return res.json({ success: true, id });
    })
  );

  app.post(
    "/api/members",
    requireGymAuth,
    route(async (req, res) => {
      let values;
      try {
        values = toDbMember(req.body || {});
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }

      values.status = values.expiry_date < new Date().toISOString().slice(0, 10) ? "Expired" : "Active";
      try {
        const member = await withTransaction(pool, async (connection) => {
          values.gym_id = req.gymId;
          values.id = await allocateTenantId(connection, req.gymId, "member_sequence", "GYM");
          const statement = insertStatement("members", values);
          await connection.execute(statement.sql, statement.values);
          const [rows] = await connection.execute(
            "SELECT * FROM members WHERE gym_id = ? AND id = ?",
            [req.gymId, values.id]
          );
          return rows[0];
        });
        const savedMember = toMember(member);
        const invoiceEmail = await sendInvoice({ member: savedMember, gym: req.gym });
        return res.status(201).json({
          success: true,
          member: savedMember,
          id: member.id,
          invoiceEmail,
        });
      } catch (error) {
        if (isDuplicateEntry(error)) {
          return res.status(409).json({ success: false, error: "A member with this phone number already exists in this gym." });
        }
        throw error;
      }
    })
  );

  app.put(
    "/api/members/:id",
    requireGymAuth,
    route(async (req, res) => {
      let values;
      try {
        values = toDbMember(req.body || {}, true);
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      if (!Object.keys(values).length) {
        return res.status(400).json({ success: false, error: "At least one member field is required." });
      }
      if (values.expiry_date) {
        values.status = values.expiry_date < new Date().toISOString().slice(0, 10) ? "Expired" : "Active";
      }
      const fields = Object.keys(values);
      try {
        const [result] = await pool.execute(
          `UPDATE members SET ${fields.map((field) => `\`${field}\` = ?`).join(", ")}
           WHERE gym_id = ? AND id = ?`,
          [...fields.map((field) => values[field]), req.gymId, req.params.id]
        );
        if (!result.affectedRows) {
          const [existing] = await pool.execute(
            "SELECT * FROM members WHERE gym_id = ? AND id = ?",
            [req.gymId, req.params.id]
          );
          if (!existing.length) return res.status(404).json({ success: false, error: "Member not found." });
        }
      } catch (error) {
        if (isDuplicateEntry(error)) {
          return res.status(409).json({ success: false, error: "A member with this phone number already exists in this gym." });
        }
        throw error;
      }
      const [rows] = await pool.execute(
        "SELECT * FROM members WHERE gym_id = ? AND id = ?",
        [req.gymId, req.params.id]
      );
      return res.json({ success: true, member: toMember(rows[0]) });
    })
  );

  app.delete(
    "/api/members/:id",
    requireGymAuth,
    route(async (req, res) => {
      const [rows] = await pool.execute(
        "SELECT * FROM members WHERE gym_id = ? AND id = ?",
        [req.gymId, req.params.id]
      );
      if (!rows.length) return res.status(404).json({ success: false, error: "Member not found." });
      await pool.execute("DELETE FROM members WHERE gym_id = ? AND id = ?", [req.gymId, req.params.id]);
      return res.json({ success: true, member: toMember(rows[0]) });
    })
  );

  app.post(
    "/api/members/:id/renew",
    requireGymAuth,
    route(async (req, res) => {
      const plan = String(req.body?.plan || "");
      const amount = Number(req.body?.amount);
      const paymentDate = String(req.body?.paymentDate || new Date().toISOString().slice(0, 10));
      if (!PLAN_MONTHS[plan]) return res.status(400).json({ success: false, error: "Select a valid membership plan." });
      if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ success: false, error: "Enter a valid renewal amount." });
      if (!isValidDate(paymentDate)) return res.status(400).json({ success: false, error: "Payment date must use the YYYY-MM-DD format." });

      const member = await withTransaction(pool, async (connection) => {
        const [existingRows] = await connection.execute(
          "SELECT * FROM members WHERE gym_id = ? AND id = ? FOR UPDATE",
          [req.gymId, req.params.id]
        );
        const existing = existingRows[0];
        if (!existing) return null;
        const today = new Date().toISOString().slice(0, 10);
        const startDate = existing.expiry_date && existing.expiry_date > today ? existing.expiry_date : today;
        const expiryDate = getExpiryDate(startDate, plan);
        await connection.execute(
          `UPDATE members SET plan = ?, joining_date = ?, expiry_date = ?, plan_fee = ?,
             fee_received = ?, payment_method = ?, payment_status = 'Paid', payment_date = ?,
             payment_completed = TRUE, status = 'Active'
           WHERE gym_id = ? AND id = ?`,
          [
            plan,
            startDate,
            expiryDate,
            amount,
            Number(existing.fee_received || 0) + amount,
            String(req.body?.paymentMethod || ""),
            paymentDate,
            req.gymId,
            req.params.id,
          ]
        );
        const [updatedRows] = await connection.execute(
          "SELECT * FROM members WHERE gym_id = ? AND id = ?",
          [req.gymId, req.params.id]
        );
        return updatedRows[0];
      });
      if (!member) return res.status(404).json({ success: false, error: "Member not found." });
      return res.json({ success: true, member: toMember(member) });
    })
  );

  const selfServiceRegistrationDisabled = (_req, res) =>
    res.status(410).json({
      success: false,
      error: "Online self-service registration is disabled. Please contact your gym.",
    });
  app.post("/api/public/register", selfServiceRegistrationDisabled);
  app.post("/api/customer/register", selfServiceRegistrationDisabled);

  app.get(
    "/api/registration-requests",
    requireGymAuth,
    route(async (req, res) => {
      const [rows] = await pool.execute(
        `SELECT * FROM registration_requests
         WHERE gym_id = ? AND status = 'Pending'
         ORDER BY created_at DESC`,
        [req.gymId]
      );
      return res.json({ success: true, requests: rows.map(toRequest) });
    })
  );

  app.post(
    "/api/registration-requests/:id/approve",
    requireGymAuth,
    route(async (req, res) => {
      try {
        const result = await withTransaction(pool, async (connection) => {
          const [requestRows] = await connection.execute(
            `SELECT * FROM registration_requests
             WHERE gym_id = ? AND request_id = ? AND status = 'Pending'
             FOR UPDATE`,
            [req.gymId, req.params.id]
          );
          if (!requestRows.length) return { notFound: true };
          const request = requestRows[0];
          const [duplicates] = await connection.execute(
            "SELECT id FROM members WHERE gym_id = ? AND phone = ? LIMIT 1",
            [req.gymId, request.phone]
          );
          if (duplicates.length) return { duplicateMember: true };

          const memberId = await allocateTenantId(connection, req.gymId, "member_sequence", "GYM");
          const memberValues = {
            gym_id: req.gymId,
            id: memberId,
            name: request.name,
            phone: request.phone,
            plan: request.plan,
            joining_date: request.joining_date,
            expiry_date: getExpiryDate(request.joining_date, request.plan),
            plan_fee: 0,
            fee_received: 0,
            payment_method: "",
            payment_status: "Pending",
            payment_completed: false,
            status: "Active",
            photo: request.photo || "",
          };
          const memberStatement = insertStatement("members", memberValues);
          await connection.execute(memberStatement.sql, memberStatement.values);
          await connection.execute(
            "UPDATE registration_requests SET status = 'Approved', reviewed_at = UTC_TIMESTAMP(3) WHERE gym_id = ? AND request_id = ? AND status = 'Pending'",
            [req.gymId, req.params.id]
          );
          const [members] = await connection.execute(
            "SELECT * FROM members WHERE gym_id = ? AND id = ?",
            [req.gymId, memberId]
          );
          const [requests] = await connection.execute(
            "SELECT * FROM registration_requests WHERE gym_id = ? AND request_id = ?",
            [req.gymId, req.params.id]
          );
          return { member: members[0], request: requests[0] };
        });

        if (result.notFound) {
          return res.status(404).json({ success: false, error: "Pending registration request not found." });
        }
        if (result.duplicateMember) {
          return res.status(409).json({ success: false, error: "A member with this phone number already exists." });
        }
        return res.json({
          success: true,
          member: toMember(result.member),
          request: toRequest(result.request),
        });
      } catch (error) {
        if (isDuplicateEntry(error)) {
          return res.status(409).json({ success: false, error: "A member with this phone number already exists." });
        }
        throw error;
      }
    })
  );

  app.post(
    "/api/registration-requests/:id/reject",
    requireGymAuth,
    route(async (req, res) => {
      const [result] = await pool.execute(
        `UPDATE registration_requests
         SET status = 'Rejected', reviewed_at = UTC_TIMESTAMP(3)
         WHERE gym_id = ? AND request_id = ? AND status = 'Pending'`,
        [req.gymId, req.params.id]
      );
      if (!result.affectedRows) {
        return res.status(404).json({ success: false, error: "Pending registration request not found." });
      }
      const [rows] = await pool.execute(
        "SELECT * FROM registration_requests WHERE gym_id = ? AND request_id = ?",
        [req.gymId, req.params.id]
      );
      return res.json({ success: true, request: toRequest(rows[0]) });
    })
  );

  app.use((error, _req, res, _next) => {
    console.error("API ERROR:", error);
    void _next;
    if (res.headersSent) return;
    return res.status(500).json({
      success: false,
      error: "The request could not be completed. Check the server logs and database configuration.",
    });
  });

  return app;
}

if (require.main === module) {
  const missing = validateConfiguration(process.env);
  if (missing.length) {
    console.error(`Missing required server configuration: ${missing.join(", ")}`);
    process.exitCode = 1;
  } else {
    const pool = mysql.createPool({
      host: process.env.MYSQL_HOST,
      port: Number(process.env.MYSQL_PORT) || 3306,
      user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD || "",
      database: process.env.MYSQL_DATABASE,
      waitForConnections: true,
      connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT) || 10,
      queueLimit: 0,
      dateStrings: true,
      timezone: "Z",
    });
    const port = Number(process.env.API_PORT) || 3001;
    const allowedOrigins = (
      process.env.APP_ORIGINS ||
      "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174"
    )
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
    const app = createApp({ pool, allowedOrigins });
    const server = app.listen(port, () => console.log(`Gym SaaS API listening on port ${port}.`));
    const shutdown = () => {
      server.close(() => {
        pool.end().then(() => process.exit(0)).catch((error) => {
          console.error("MYSQL POOL SHUTDOWN ERROR:", error);
          process.exit(1);
        });
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }
}

module.exports = {
  buildMemberInvoice,
  createApp,
  getExpiryDate,
  getSubscriptionState,
  nextSubscriptionPeriod,
  hashPassword,
  slugify,
  toDbMember,
  toMember,
  sendMemberInvoice,
  validateConfiguration,
  verifyPassword,
};
