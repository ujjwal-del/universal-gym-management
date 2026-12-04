const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const XLSX = require("xlsx");
const {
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
} = require("./server.cjs");

test("membership expiry clamps end-of-month dates", () => {
  assert.equal(getExpiryDate("2024-01-31", "Monthly"), "2024-02-29");
  assert.equal(getExpiryDate("2025-08-31", "Quarterly"), "2025-11-30");
  assert.equal(getExpiryDate("2024-08-31", "Half Year"), "2025-02-28");
  assert.equal(getExpiryDate("2024-02-29", "Yearly"), "2025-02-28");
});

test("unknown plans and invalid dates are rejected by expiry calculation", () => {
  assert.equal(getExpiryDate("2025-01-01", "Unknown"), null);
  assert.equal(getExpiryDate("not-a-date", "Monthly"), null);
  assert.throws(
    () =>
      toDbMember({
        name: "Alex Member",
        phone: "9876543210",
        plan: "Monthly",
        joiningDate: "2025-02-31",
      }),
    /YYYY-MM-DD/
  );
});

test("subscription trials and unpaid renewals receive a seven-day grace period", () => {
  const gym = { subscription_status: "trialing", trial_ends_at: "2025-01-08 00:00:00.000" };
  assert.equal(getSubscriptionState(gym, new Date("2025-01-07T23:59:59Z")).status, "trialing");
  assert.equal(getSubscriptionState(gym, new Date("2025-01-08T00:00:00Z")).status, "past_due");
  assert.equal(getSubscriptionState(gym, new Date("2025-01-15T00:00:00Z")).locked, true);
  assert.equal(getSubscriptionState({ subscription_status: "suspended" }).locked, true);
  assert.equal(getSubscriptionState({ subscription_status: "active" }).locked, false);
});

test("subscription invoice periods advance monthly and clamp month-end dates", () => {
  assert.deepEqual(nextSubscriptionPeriod("2024-01-31"), {
    start: "2024-01-31",
    end: "2024-02-29",
  });
});

test("gym slugs are normalized and bounded", () => {
  assert.equal(slugify("  Iron & Core Fitness  "), "iron-core-fitness");
  assert.ok(slugify("a".repeat(80)).length <= 48);
});

test("member storage ignores fingerprint data and maps supported fields", () => {
  const member = toDbMember({
    name: "  Alex Member ",
    phone: "98765 43210",
    plan: "Monthly",
    joiningDate: "2025-01-31",
    fingerprintId: "should-not-be-saved",
  });

  assert.equal(member.name, "Alex Member");
  assert.equal(member.phone, "9876543210");
  assert.equal(member.expiry_date, "2025-02-28");
  assert.equal(Object.hasOwn(member, "fingerprint_id"), false);
});

test("member responses map database names to the dashboard contract", () => {
  const member = toMember({
    id: "GYM-00001",
    email: "member@example.test",
    gender: "Female",
    joining_date: "2025-01-01",
    plan_fee: "1700",
    payment_completed: true,
    status: "Active",
  });

  assert.equal(member.joiningDate, "2025-01-01");
  assert.equal(member.planFee, 1700);
  assert.equal(member.paymentCompleted, true);
  assert.equal(member.email, "member@example.test");
  assert.equal(member.gender, "Female");
  assert.equal(Object.hasOwn(member, "fingerprintId"), false);
});

test("member email, gender, and admission payment methods are validated", () => {
  const member = toDbMember({
    name: "  Alex Member ",
    phone: "9876543210",
    email: " Alex@Example.Test ",
    gender: "Male",
    plan: "Monthly",
    joiningDate: "2025-01-31",
    paymentMethod: "Cash",
  });
  assert.equal(member.email, "alex@example.test");
  assert.equal(member.gender, "Male");
  assert.equal(member.payment_method, "Cash");
  assert.throws(() => toDbMember({ email: "not-an-email" }, true), /valid member email/);
  assert.throws(() => toDbMember({ gender: "Other" }, true), /Male or Female/);
  assert.throws(() => toDbMember({
    name: "Alex",
    phone: "9876543210",
    plan: "Monthly",
    paymentMethod: "Card",
  }), /UPI or Cash/);
  assert.throws(() => toDbMember({
    name: "Alex",
    phone: "9876543210",
    plan: "Monthly",
    paymentStatus: "Paid",
  }), /received payment/);
  assert.equal(toDbMember({
    name: "Alex",
    phone: "9876543210",
    plan: "Monthly",
    paymentStatus: "Pending",
  }).payment_status, "Pending");
});

test("member invoice is formatted, escaped, and delivered when SMTP is configured", async () => {
  const gym = {
    name: "Iron & Core",
    contact_phone: "9876543210",
    contact_email: "office@example.test",
    address: "Main <Street>",
  };
  const member = {
    id: "GYM-00001",
    name: "<Alex>",
    email: "alex@example.test",
    phone: "9000000000",
    gender: "Male",
    plan: "Monthly",
    joiningDate: "2025-01-01",
    expiryDate: "2025-02-01",
    planFee: 1700,
    feeReceived: 1000,
    paymentMethod: "Cash",
    paymentStatus: "Partial",
    paymentDate: "2025-01-01",
  };
  const invoice = buildMemberInvoice({ gym, member });
  assert.match(invoice.subject, /Iron & Core/);
  assert.match(invoice.html, /&lt;Alex&gt;/);
  assert.match(invoice.html, /Cash/);
  assert.match(invoice.html, /₹700\.00/);
  assert.doesNotMatch(invoice.html, /<Alex>/);

  let deliveredMessage;
  const result = await sendMemberInvoice({
    gym,
    member,
    env: { SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_FROM: "billing@example.test" },
    transporter: {
      async sendMail(message) {
        deliveredMessage = message;
        return { messageId: "test-message" };
      },
    },
  });
  assert.equal(result.status, "sent");
  assert.equal(deliveredMessage.to, member.email);
  assert.match(deliveredMessage.html, /Membership invoice/i);
  assert.equal(
    (await sendMemberInvoice({ gym, member: { ...member, email: "" }, env: {} })).status,
    "skipped"
  );
  assert.equal(
    (await sendMemberInvoice({ gym, member, env: {} })).status,
    "not_configured"
  );
});

test("partial member updates validate supplied fields without requiring a full member", () => {
  assert.deepEqual(
    toDbMember({ paymentStatus: "Paid", paymentCompleted: "true" }, true),
    { payment_status: "Paid", payment_completed: true }
  );
  assert.throws(
    () => toDbMember({ planFee: -1 }, true),
    /non-negative/
  );
  assert.throws(
    () => toDbMember({ paymentDate: "2025-02-30" }, true),
    /YYYY-MM-DD/
  );
});

test("server configuration requires MySQL host, user, and database", () => {
  assert.deepEqual(validateConfiguration({}), [
    "MYSQL_HOST",
    "MYSQL_USER",
    "MYSQL_DATABASE",
  ]);
  assert.deepEqual(
    validateConfiguration({
      MYSQL_HOST: "127.0.0.1",
      MYSQL_USER: "cuboid_app",
      MYSQL_DATABASE: "cuboid_gym",
    }),
    []
  );
});

test("passwords are stored as salted scrypt hashes and verified safely", async () => {
  const password = "correct horse battery staple";
  const storedHash = await hashPassword(password);

  assert.notEqual(storedHash, password);
  assert.match(storedHash, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword(password, storedHash), true);
  assert.equal(await verifyPassword("wrong password", storedHash), false);
  assert.equal(await verifyPassword(password, "invalid"), false);
});

test("API reports its test endpoint and protects auth check without a token", async (t) => {
  const app = createApp({ pool: { execute: async () => [[], []] } });
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => resolve(listeningServer));
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const testResponse = await fetch(`${baseUrl}/api/test`);
  assert.equal(testResponse.status, 200);
  assert.deepEqual(await testResponse.json(), {
    success: true,
    message: "Gym server is working.",
  });

  const authResponse = await fetch(`${baseUrl}/api/auth/check`);
  assert.equal(authResponse.status, 401);
  assert.deepEqual(await authResponse.json(), {
    success: false,
    error: "Authentication required.",
  });

  const signupResponse = await fetch(`${baseUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gymName: "X", email: "not-an-email", password: "short" }),
  });
  assert.equal(signupResponse.status, 403);
  assert.deepEqual(await signupResponse.json(), {
    success: false,
    error: "Gym workspaces and owner accounts are created by a platform administrator.",
  });

  const publicRegistrationResponse = await fetch(`${baseUrl}/api/public/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test", phone: "9000000000", plan: "Monthly" }),
  });
  assert.equal(publicRegistrationResponse.status, 410);
});

test("MySQL-backed login creates a session and scopes access to gym membership", async (t) => {
  const user = {
    id: "user-1",
    email: "owner@example.test",
    password_hash: await hashPassword("owner-password-123"),
  };
  const gym = {
    id: "gym-1",
    gym_id: "gym-1",
    name: "Iron Core",
    slug: "iron-core",
    subscription_plan: "standard",
    subscription_status: "trialing",
    role: "owner",
    created_at: "2025-01-01 00:00:00.000",
  };
  let storedAccessTokenHash;
  const pool = {
    async execute(sql, values) {
      if (sql.includes("FROM users WHERE email")) return [[user], []];
      if (sql.includes("FROM platform_admins")) return [[], []];
      if (sql.startsWith("INSERT INTO user_sessions")) {
        storedAccessTokenHash = values[1];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("FROM user_sessions s")) {
        return storedAccessTokenHash.equals(values[0])
          ? [[{ session_id: "session-1", user_id: user.id, email: user.email }], []]
          : [[], []];
      }
      if (sql.includes("FROM gym_memberships gm")) return [[gym], []];
      if (sql.includes("FROM members WHERE gym_id = ?")) {
        assert.equal(values[0], gym.id);
        return [[{
          id: "GYM-00001",
          name: "=1+1",
          phone: "9000000000",
          plan: "Monthly",
          plan_fee: "1700.00",
          fee_received: "1700.00",
          payment_completed: true,
          status: "Active",
        }], []];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
  const app = createApp({ pool });
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => resolve(listeningServer));
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const loginResponse = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: "owner-password-123" }),
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(login.success, true);
  assert.equal(login.user.id, user.id);
  assert.equal(login.gym.id, gym.id);
  assert.equal(
    storedAccessTokenHash.equals(crypto.createHash("sha256").update(login.token).digest()),
    true
  );

  const authResponse = await fetch(`${baseUrl}/api/auth/check`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(authResponse.status, 200);
  assert.deepEqual(await authResponse.json(), {
    success: true,
    authenticated: true,
    user: { id: user.id, email: user.email },
    gym: {
      id: gym.id,
      name: gym.name,
      slug: gym.slug,
      subscription_plan: gym.subscription_plan,
      subscription_status: gym.subscription_status,
      subscription_locked: false,
      standard_monthly_price: 0,
      trial_ends_at: null,
      subscription_period_end: null,
    },
    role: "owner",
    isPlatformAdmin: false,
  });

  const memberExportResponse = await fetch(`${baseUrl}/api/gym/export.xlsx`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(memberExportResponse.status, 200);
  assert.match(memberExportResponse.headers.get("content-type"), /spreadsheetml\.sheet/);
  const memberWorkbook = XLSX.read(Buffer.from(await memberExportResponse.arrayBuffer()));
  const exportedMembers = XLSX.utils.sheet_to_json(memberWorkbook.Sheets.Members);
  assert.equal(exportedMembers[0].Name, "'=1+1");

  const otherGymResponse = await fetch(`${baseUrl}/api/auth/check`, {
    headers: {
      Authorization: `Bearer ${login.token}`,
      "X-Gym-Id": "another-gym",
    },
  });
  assert.equal(otherGymResponse.status, 403);

  const platformResponse = await fetch(`${baseUrl}/api/platform/gyms`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(platformResponse.status, 403);
  const platformExportResponse = await fetch(`${baseUrl}/api/platform/export.xlsx`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(platformExportResponse.status, 403);
  const deviceAccessResponse = await fetch(`${baseUrl}/api/platform/gyms/gym-1/devices`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(deviceAccessResponse.status, 403);

  const createGymResponse = await fetch(`${baseUrl}/api/platform/gyms`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      gymName: "Not Allowed",
      email: "new-owner@example.test",
      password: "new-owner-password-123",
    }),
  });
  assert.equal(createGymResponse.status, 403);
});

test("platform admins can manage all gyms without a gym membership", async (t) => {
  const user = {
    id: "platform-user-1",
    email: "platform@example.test",
    password_hash: await hashPassword("platform-password-123"),
  };
  let storedAccessTokenHash;
  let updatedGym;
  let createdGym;
  let createdOwnerEmail = "";
  let deviceRow;
  const gym = {
    id: "gym-2",
    name: "BondTech Test Gym",
    slug: "bondtech-test-gym",
    contact_phone: "",
    contact_email: "",
    address: "",
    timezone: "Asia/Kolkata",
    subscription_plan: "standard",
    subscription_status: "trialing",
    created_at: "2025-01-01 00:00:00.000",
    owner_email: "owner@example.test",
    member_count: 2,
  };
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      if (sql.startsWith("SELECT id FROM gyms WHERE id = ? FOR UPDATE")) {
        return [[{ id: gym.id }], []];
      }
      if (sql.startsWith("UPDATE gyms")) {
        updatedGym = {
          ...gym,
          name: values[0],
          contact_phone: values[1],
          contact_email: values[2],
          address: values[3],
          timezone: values[4],
          subscription_plan: values[5],
          subscription_status: values[6],
        };
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("JOIN gym_memberships gm") && sql.includes("role = 'owner'")) {
        return [[{ id: "gym-owner-user" }], []];
      }
      if (sql.startsWith("UPDATE users SET email = ?, password_hash = ?")) {
        assert.match(values[1], /^scrypt\$16384\$8\$1\$/);
        updatedGym.owner_email = values[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith("UPDATE user_sessions SET revoked_at")) {
        assert.equal(values[0], "gym-owner-user");
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith("INSERT INTO users")) {
        createdOwnerEmail = values[1];
        assert.match(values[2], /^scrypt\$16384\$8\$1\$/);
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith("INSERT INTO gyms")) {
        createdGym = {
          id: values[0],
          name: values[1],
          slug: values[2],
          contact_phone: values[3],
          contact_email: values[4],
          address: values[5],
          timezone: values[6],
          subscription_plan: values[7],
          subscription_status: "trialing",
          owner_email: createdOwnerEmail,
          member_count: 0,
        };
        return [{ affectedRows: 1 }, []];
      }
      if (
        sql.startsWith("INSERT INTO gym_memberships") ||
        sql.startsWith("INSERT INTO gym_counters")
      ) {
        return [{ affectedRows: 1 }, []];
      }
      throw new Error(`Unexpected transactional SQL in test: ${sql}`);
    },
  };
  const pool = {
    async getConnection() {
      return connection;
    },
    async execute(sql, values) {
      if (sql.includes("FROM users WHERE email")) return [[user], []];
      if (sql.includes("FROM platform_admins")) return [[{ user_id: user.id }], []];
      if (sql.startsWith("INSERT INTO user_sessions")) {
        storedAccessTokenHash = values[1];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("FROM user_sessions s")) {
        return storedAccessTokenHash.equals(values[0])
          ? [[{ session_id: "platform-session-1", user_id: user.id, email: user.email }], []]
          : [[], []];
      }
      if (sql.startsWith("SELECT id FROM gyms WHERE id = ?")) {
        return [[{ id: gym.id }], []];
      }
      if (sql.startsWith("INSERT INTO gym_devices")) {
        deviceRow = {
          id: values[0],
          gym_id: values[1],
          name: values[2],
          device_type: values[3],
          manufacturer: values[4],
          model: values[5],
          host: values[6],
          port: values[7],
          protocol: values[8],
          username: values[9],
          secret_ciphertext: values[10],
          enabled: values[11],
          created_at: "2025-01-01 00:00:00.000",
          updated_at: "2025-01-01 00:00:00.000",
        };
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("FROM gym_devices WHERE id = ?")) return [[deviceRow], []];
      if (sql.includes("FROM gyms g") && sql.includes("WHERE g.id = ?")) {
        return [[createdGym || updatedGym || gym], []];
      }
      if (sql.includes("FROM gyms g")) return [[createdGym || updatedGym || gym], []];
      if (sql.includes("FROM gym_memberships gm")) return [[], []];
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
  const app = createApp({ pool });
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => resolve(listeningServer));
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const loginResponse = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: "platform-password-123" }),
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(login.isPlatformAdmin, true);
  assert.equal(login.role, "platform_admin");
  assert.equal(login.gym, null);

  const authResponse = await fetch(`${baseUrl}/api/auth/check`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(authResponse.status, 200);
  const auth = await authResponse.json();
  assert.equal(auth.isPlatformAdmin, true);
  assert.equal(auth.role, "platform_admin");
  assert.equal(auth.gym, null);

  const gymListResponse = await fetch(`${baseUrl}/api/platform/gyms`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(gymListResponse.status, 200);
  const gymList = await gymListResponse.json();
  assert.equal(gymList.gyms[0].id, gym.id);
  assert.equal(gymList.gyms[0].member_count, 2);

  const platformExportResponse = await fetch(`${baseUrl}/api/platform/export.xlsx`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(platformExportResponse.status, 200);
  const platformWorkbook = XLSX.read(Buffer.from(await platformExportResponse.arrayBuffer()));
  assert.equal(platformWorkbook.SheetNames[0], "Gyms");

  const invalidPlanResponse = await fetch(`${baseUrl}/api/platform/gyms/${gym.id}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: gym.name,
      subscriptionPlan: "pro",
      subscriptionStatus: "active",
    }),
  });
  assert.equal(invalidPlanResponse.status, 400);

  const updateResponse = await fetch(`${baseUrl}/api/platform/gyms/${gym.id}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "BondTech Demo Gym",
      subscriptionPlan: "biometric",
      subscriptionStatus: "active",
      ownerEmail: "updated-owner@example.test",
      ownerPassword: "reset-owner-password-123",
    }),
  });
  assert.equal(updateResponse.status, 200);
  const update = await updateResponse.json();
  assert.equal(update.gym.name, "BondTech Demo Gym");
  assert.equal(update.gym.subscription_plan, "biometric");
  assert.equal(update.gym.subscription_status, "active");
  assert.equal(update.gym.owner_email, "updated-owner@example.test");

  const previousEncryptionKey = process.env.DEVICE_ENCRYPTION_KEY;
  process.env.DEVICE_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  t.after(() => {
    if (previousEncryptionKey === undefined) delete process.env.DEVICE_ENCRYPTION_KEY;
    else process.env.DEVICE_ENCRYPTION_KEY = previousEncryptionKey;
  });
  const invalidDeviceResponse = await fetch(`${baseUrl}/api/platform/gyms/${gym.id}/devices`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "Invalid device", deviceType: "face", host: "192.168.10.20", port: 0 }),
  });
  assert.equal(invalidDeviceResponse.status, 400);
  const deviceResponse = await fetch(`${baseUrl}/api/platform/gyms/${gym.id}/devices`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Front gate",
      deviceType: "face_fingerprint",
      manufacturer: "Demo Vendor",
      model: "Sample 1",
      host: "192.168.10.20",
      port: 4370,
      protocol: "https",
      username: "device-admin",
      secret: "device-secret-value",
      enabled: true,
    }),
  });
  assert.equal(deviceResponse.status, 201);
  const device = await deviceResponse.json();
  assert.equal(device.device.hasCredentials, true);
  assert.equal(device.device.connectionStatus, "unverified");
  assert.equal(JSON.stringify(device).includes("device-secret-value"), false);
  assert.notEqual(deviceRow.secret_ciphertext, "device-secret-value");

  const createResponse = await fetch(`${baseUrl}/api/platform/gyms`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${login.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      gymName: "New Test Gym",
      email: "new-owner@example.test",
      password: "new-owner-password-123",
    }),
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.equal(created.gym.name, "New Test Gym");
  assert.equal(created.gym.owner_email, "new-owner@example.test");
  assert.match(created.gym.slug, /^new-test-gym-/);

  const tenantResponse = await fetch(`${baseUrl}/api/members`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(tenantResponse.status, 403);
});
