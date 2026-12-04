import { useEffect, useMemo, useState } from "react";

import {
  AppBar,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  MenuItem as MuiMenuItem,
  TextField,
  Toolbar,
  Typography,
} from "@mui/material";

import {
  Dashboard as DashboardIcon,
  People,
  Payments,
  AccountBalanceWallet,
  Settings,
  Search,
  PersonAdd,
  Warning,
  CheckCircle,
  Cancel,
  PhotoCamera,
  Delete as DeleteIcon,
  Logout,
  Visibility,
  VisibilityOff,
  Lock,
  WhatsApp,
  Send,
  Menu,
  SelectAll,
  ClearAll,
  Message,
    PendingActions,
  ThumbUp,
  ThumbDown,
  TrendingUp,
  TrendingDown,
  CalendarMonth,
  NotificationsNone,
  MoreHoriz,
  Close,
  Email,
  Phone,
  EventAvailable,
  MonetizationOn,
  GroupAdd,
  FitnessCenter,
  ArrowUpward,
  ChevronRight,
  BarChart,
  PieChart,
  Edit,
  Save,
  FileDownload,
} from "@mui/icons-material";

import MemberAssistantBot from "./CustomerBot.jsx";

const drawerWidth = 240;

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";
const ACTIVE_PORTAL = window.location.pathname.replace(/\/+$/, "") === "/super-admin"
  ? "super-admin"
  : "gym";
const PLAN_FEES = { Monthly: 1700, Quarterly: 4500, "Half Year": 8000, Yearly: 13999 };
const getPlanFee = (plan) => PLAN_FEES[plan] || 0;

/* =========================================================
   AUTH STORAGE
========================================================= */

function getStoredToken() {
  return localStorage.getItem("gym_admin_token");
}

function getStoredRefreshToken() {
  return localStorage.getItem("gym_admin_refresh_token");
}

function storeToken(token, refreshToken) {
  localStorage.setItem("gym_admin_token", token);
  if (refreshToken) {
    localStorage.setItem("gym_admin_refresh_token", refreshToken);
  }
}

function removeToken() {
  localStorage.removeItem("gym_admin_token");
  localStorage.removeItem("gym_admin_refresh_token");
}

/* =========================================================
   AUTHENTICATED FETCH
========================================================= */

async function authFetch(url, options = {}) {
  const request = (token) => {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(url, { ...options, headers });
  };

  let response = await request(getStoredToken());
  if (response.status === 402 && typeof window !== "undefined") {
    window.dispatchEvent(new Event("gym-subscription-required"));
  }
  if (response.status !== 401 || !getStoredRefreshToken()) return response;

  try {
    const refreshResponse = await fetch(`${API_URL}/api/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: getStoredRefreshToken() }),
    });
    const data = await refreshResponse.json();
    if (!refreshResponse.ok || !data.success || !data.token) {
      removeToken();
      return response;
    }
    storeToken(data.token, data.refreshToken);
    response = await request(data.token);
    return response;
  } catch (error) {
    console.error("SESSION REFRESH ERROR:", error);
    return response;
  }
}

async function downloadExcelFile(url, fileName) {
  const response = await authFetch(url);
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Could not download the Excel export.");
  }
  const blob = await response.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
}

/* =========================================================
   EXPIRY DATE
========================================================= */

function getExpiryDate(joiningDate, plan) {
  if (!joiningDate) return "";

  // Membership duration is determined by the selected plan:
  // Monthly = 1 month
  // Quarterly = 3 months
  // Half Year = 6 months
  // Yearly = 12 months
  const planMonths = {
    Monthly: 1,
    Quarterly: 3,
    "Half Year": 6,
    Yearly: 12,
  };

  const monthsToAdd = planMonths[plan] || 1;

  // Use local calendar components so changing either the
  // joining date OR plan immediately produces the correct expiry.
  const [year, month, day] = String(joiningDate)
    .split("-")
    .map(Number);

  if (!year || !month || !day) return "";

  // Start on the first day of the target month, then clamp the
  // original day to the last valid day of that target month.
  const target = new Date(
    year,
    month - 1 + monthsToAdd,
    1
  );

  const lastDay = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0
  ).getDate();

  target.setDate(Math.min(day, lastDay));

  return [
    target.getFullYear(),
    String(target.getMonth() + 1).padStart(2, "0"),
    String(target.getDate()).padStart(2, "0"),
  ].join("-");
}

/* =========================================================
   FORMAT JOINING DATE
========================================================= */

function formatDisplayDate(dateString) {
  if (!dateString) return "—";

  const date = new Date(`${dateString}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return dateString;
  }

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getMonthGrowth(current, previous) {
  if (previous <= 0) {
    return {
      delta: current > 0 ? "New" : "—",
      note: current > 0 ? "no prior baseline" : "no prior data",
    };
  }
  const change = ((current - previous) / previous) * 100;
  return {
    delta: `${change > 0 ? "+" : ""}${change.toFixed(1)}%`,
    note: "vs same period last month",
  };
}

/* =========================================================
   FORMAT PHONE FOR WHATSAPP
========================================================= */

function getWhatsAppNumber(phone) {
  if (!phone) return "";

  let number = String(phone).replace(/\D/g, "");

  /*
    India numbers:
    9876543210
    919876543210
  */

  if (number.length === 10) {
    number = `91${number}`;
  }

  return /^[1-9]\d{9,14}$/.test(number) ? number : "";
}

/* =========================================================
   REPLACE MESSAGE VARIABLES
========================================================= */

function prepareWhatsAppMessage(message, member) {
  return message
    .replace(/\{name\}/gi, member.name || "")
    .replace(/\{id\}/gi, member.id || "")
    .replace(/\{phone\}/gi, member.phone || "")
    .replace(/\{plan\}/gi, member.plan || "")
    .replace(/\{expiry\}/gi, member.expiryDate || "");
}

/* =========================================================
   MAIN APP
========================================================= */

function App() {
  const portal = ACTIVE_PORTAL;
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [gym, setGym] = useState(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [portalNotice, setPortalNotice] = useState("");

  useEffect(() => {
    async function checkLogin() {
      const token = getStoredToken();

      if (!token) {
        setCheckingAuth(false);
        return;
      }

      try {
        const response = await authFetch(
          `${API_URL}/api/auth/check`
        );

        if (response.ok) {
          const data = await response.json();
          const isAllowed = portal === "super-admin"
            ? Boolean(data.isPlatformAdmin)
            : Boolean(data.gym);
          if (isAllowed) {
            setGym(data.gym || null);
            setIsPlatformAdmin(Boolean(data.isPlatformAdmin));
            setAuthenticated(true);
          } else {
            removeToken();
            setPortalNotice(
              portal === "super-admin"
                ? "This account is not authorized for Super Admin. Contact the platform administrator."
                : "This account has no gym workspace assigned. Contact the platform administrator."
            );
          }
        } else {
          removeToken();
        }
      } catch (error) {
        console.error("AUTH CHECK ERROR:", error);
        removeToken();
      }

      setCheckingAuth(false);
    }

    checkLogin();
  }, []);

  if (checkingAuth) {
    return <LoadingScreen />;
  }

  if (!authenticated) {
    return (
      <LoginScreen
        portal={portal}
        accessNotice={portalNotice}
        onLogin={(data) => {
          setGym(data.gym || null);
          setIsPlatformAdmin(Boolean(data.isPlatformAdmin));
          setAuthenticated(true);
        }}
      />
    );
  }
  if (portal === "super-admin") {
    return (
      <PlatformAdminDashboard
        onLogout={() => {
          setAuthenticated(false);
          setIsPlatformAdmin(false);
          setGym(null);
        }}
      />
    );
  }
  return (
    <GymDashboard
      gym={gym}
      onGymUpdated={setGym}
      onLogout={() => {
        setAuthenticated(false);
        setIsPlatformAdmin(false);
        setGym(null);
      }}
    />
  );
}

// eslint-disable-next-line react/prop-types
function PlatformAdminDashboard({ onLogout }) {
  const [gyms, setGyms] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [savedId, setSavedId] = useState("");
  const [error, setError] = useState("");
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [creatingGym, setCreatingGym] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deviceOpenId, setDeviceOpenId] = useState("");
  const [createForm, setCreateForm] = useState({
    gymName: "",
    email: "",
    password: "",
    contactPhone: "",
    contactEmail: "",
    address: "",
    timezone: "Asia/Kolkata",
    subscriptionPlan: "standard",
    standardMonthlyPrice: "300",
  });
  const [createdCredentials, setCreatedCredentials] = useState(null);

  async function loadGyms() {
    setLoading(true);
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/platform/gyms`);
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not load gym workspaces.");
      }
      setGyms(data.gyms || []);
    } catch (loadError) {
      console.error("PLATFORM GYM LOAD ERROR:", loadError);
      setError(loadError.message || "Could not load gym workspaces.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadGyms();
  }, []);

  const filteredGyms = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return gyms;
    return gyms.filter((gymItem) =>
      [gymItem.name, gymItem.slug, gymItem.owner_email]
        .some((value) => String(value || "").toLowerCase().includes(query))
    );
  }, [gyms, search]);

  const memberCount = gyms.reduce((total, gymItem) => total + Number(gymItem.member_count || 0), 0);

  async function saveGym(gymItem) {
    setSavingId(gymItem.id);
    setSavedId("");
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/platform/gyms/${encodeURIComponent(gymItem.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: gymItem.name,
          contactPhone: gymItem.contact_phone || "",
          contactEmail: gymItem.contact_email || "",
          address: gymItem.address || "",
          timezone: gymItem.timezone || "Asia/Kolkata",
          ownerEmail: gymItem.owner_email || "",
          ownerPassword: gymItem.ownerPassword || "",
          subscriptionPlan: gymItem.subscription_plan,
          subscriptionStatus: gymItem.subscription_status,
          standardMonthlyPrice: gymItem.standard_monthly_price,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not save this gym.");
      }
      setGyms((current) => current.map((item) => item.id === gymItem.id ? data.gym : item));
      setSavedId(gymItem.id);
    } catch (saveError) {
      console.error("PLATFORM GYM UPDATE ERROR:", saveError);
      setError(saveError.message || "Could not save this gym.");
    } finally {
      setSavingId("");
    }
  }

  async function createGym() {
    setError("");
    setCreatedCredentials(null);
    setCreatingGym(true);
    try {
      const response = await authFetch(`${API_URL}/api/platform/gyms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createForm),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not create the gym workspace.");
      }
      setGyms((current) => [data.gym, ...current]);
      setCreatedCredentials({
        gymName: data.gym.name,
        email: createForm.email.trim().toLowerCase(),
        password: createForm.password,
      });
      setCreateForm({
        gymName: "",
        email: "",
        password: "",
        contactPhone: "",
        contactEmail: "",
        address: "",
        timezone: "Asia/Kolkata",
        subscriptionPlan: "standard",
        standardMonthlyPrice: "300",
      });
      setCreateFormOpen(false);
    } catch (createError) {
      console.error("PLATFORM GYM CREATE ERROR:", createError);
      setError(createError.message || "Could not create the gym workspace.");
    } finally {
      setCreatingGym(false);
    }
  }

  async function exportGyms() {
    setError("");
    setExporting(true);
    try {
      await downloadExcelFile(`${API_URL}/api/platform/export.xlsx`, "bondtech-gyms.xlsx");
    } catch (exportError) {
      console.error("PLATFORM EXPORT ERROR:", exportError);
      setError(exportError.message || "Could not download the gym export.");
    } finally {
      setExporting(false);
    }
  }

  async function logout() {
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/logout`, { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not sign out.");
      }
      removeToken();
      onLogout();
    } catch (logoutError) {
      console.error("PLATFORM ADMIN LOGOUT ERROR:", logoutError);
      setError(logoutError.message || "Could not sign out.");
    }
  }

  const inputStyles = {
    "& .MuiInputLabel-root": { color: "#94a3b8" },
    "& .MuiInputLabel-root.Mui-focused": { color: "#38bdf8" },
    "& .MuiOutlinedInput-root": {
      color: "#e2e8f0",
      backgroundColor: "rgba(15, 23, 42, .62)",
      "& fieldset": { borderColor: "rgba(148, 163, 184, .28)" },
      "&:hover fieldset": { borderColor: "rgba(56, 189, 248, .65)" },
      "&.Mui-focused fieldset": { borderColor: "#38bdf8" },
    },
  };

  return (
    <Box sx={{ minHeight: "100vh", color: "#e2e8f0", background: "radial-gradient(circle at 12% 0%, #14213d 0, #080d19 42%, #05070d 100%)" }}>
      <Box sx={{ maxWidth: 1320, mx: "auto", px: { xs: 2, md: 4 }, py: { xs: 3, md: 5 } }}>
        <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ xs: "stretch", sm: "center" }} spacing={2} sx={{ mb: 4 }}>
          <Box>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Box sx={{ width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 2, color: "#67e8f9", background: "rgba(14, 165, 233, .14)", border: "1px solid rgba(56, 189, 248, .28)" }}>
                <FitnessCenter />
              </Box>
              <Box>
                <Typography variant="h5" fontWeight={800}>BondTech Super Admin</Typography>
                <Typography variant="body2" sx={{ color: "#94a3b8" }}>Manage every gym workspace from one place</Typography>
              </Box>
            </Stack>
          </Box>
          <Button onClick={logout} startIcon={<Logout />} variant="outlined" sx={{ alignSelf: { xs: "flex-start", sm: "auto" }, color: "#e2e8f0", borderColor: "rgba(148, 163, 184, .35)" }}>
            Sign out
          </Button>
        </Stack>

        <Grid container spacing={2} sx={{ mb: 3 }}>
          {[
            { label: "Total gyms", value: gyms.length },
            { label: "Total members", value: memberCount },
            { label: "Active subscriptions", value: gyms.filter((item) => item.subscription_status === "active").length },
          ].map((stat) => (
            <Grid item xs={12} sm={4} key={stat.label}>
              <Card sx={{ height: "100%", color: "#e2e8f0", background: "rgba(15, 23, 42, .76)", border: "1px solid rgba(148, 163, 184, .15)", borderRadius: 3 }}>
                <CardContent>
                  <Typography variant="body2" sx={{ color: "#94a3b8" }}>{stat.label}</Typography>
                  <Typography variant="h4" fontWeight={800} sx={{ mt: 1 }}>{stat.value}</Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>

        <SubscriptionInvoiceReview />

        <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ xs: "stretch", sm: "center" }} spacing={2} sx={{ mb: 2 }}>
          <Typography variant="h6" fontWeight={700}>All gym workspaces</Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <TextField
              size="small"
              label="Search gyms or owners"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              sx={{ width: { xs: "100%", sm: 300 }, ...inputStyles }}
            />
            <Button
              onClick={exportGyms}
              disabled={exporting || loading}
              startIcon={exporting ? <CircularProgress size={16} color="inherit" /> : <FileDownload />}
              variant="outlined"
              sx={{ color: "#e2e8f0", borderColor: "rgba(148, 163, 184, .35)" }}
            >
              Export Excel
            </Button>
            <Button onClick={loadGyms} disabled={loading} variant="outlined" sx={{ color: "#e2e8f0", borderColor: "rgba(148, 163, 184, .35)" }}>
              Refresh
            </Button>
            <Button onClick={() => setCreateFormOpen((open) => !open)} variant="contained" sx={{ background: "#0284c7", "&:hover": { background: "#0369a1" } }}>
              Create gym
            </Button>
          </Stack>
        </Stack>

        {error && (
          <Card sx={{ mb: 2, background: "rgba(127, 29, 29, .28)", border: "1px solid rgba(248, 113, 113, .4)" }}>
            <CardContent sx={{ py: "12px !important" }}>
              <Typography color="#fecaca">{error}</Typography>
            </CardContent>
          </Card>
        )}

        {createdCredentials && (
          <Card sx={{ mb: 2, color: "#dcfce7", background: "rgba(20, 83, 45, .32)", border: "1px solid rgba(74, 222, 128, .35)" }}>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
                <Box>
                  <Typography fontWeight={800}>{createdCredentials.gymName} was created.</Typography>
                  <Typography variant="body2" sx={{ mt: 1 }}>Owner login: {createdCredentials.email}</Typography>
                  <Typography variant="body2">Temporary password: {createdCredentials.password}</Typography>
                  <Typography variant="caption" sx={{ display: "block", mt: 1, color: "#bbf7d0" }}>
                    Share these credentials securely. This password is only displayed until you dismiss or leave this page.
                  </Typography>
                </Box>
                <Button onClick={() => setCreatedCredentials(null)} sx={{ color: "#dcfce7" }}>Dismiss</Button>
              </Stack>
            </CardContent>
          </Card>
        )}

        {createFormOpen && (
          <Card sx={{ mb: 2, color: "#e2e8f0", background: "rgba(15, 23, 42, .76)", border: "1px solid rgba(56, 189, 248, .25)", borderRadius: 3 }}>
            <CardContent>
              <Typography variant="h6" fontWeight={750} sx={{ mb: 2 }}>Create gym and owner login</Typography>
              <Grid container spacing={1.5}>
                <Grid item xs={12} md={4}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Gym name"
                    value={createForm.gymName}
                    onChange={(event) => setCreateForm((form) => ({ ...form, gymName: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12} md={4}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Contact phone"
                    value={createForm.contactPhone}
                    onChange={(event) => setCreateForm((form) => ({ ...form, contactPhone: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12} md={4}>
                  <TextField
                    fullWidth
                    size="small"
                    type="email"
                    label="Gym contact email"
                    value={createForm.contactEmail}
                    onChange={(event) => setCreateForm((form) => ({ ...form, contactEmail: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12} md={6}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Gym address"
                    value={createForm.address}
                    onChange={(event) => setCreateForm((form) => ({ ...form, address: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12} md={3}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Timezone"
                    value={createForm.timezone}
                    onChange={(event) => setCreateForm((form) => ({ ...form, timezone: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12} md={3}>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    label="Subscription plan"
                    value={createForm.subscriptionPlan}
                    onChange={(event) => setCreateForm((form) => ({ ...form, subscriptionPlan: event.target.value }))}
                    sx={inputStyles}
                  >
                    <MuiMenuItem value="standard">Standard · no biometric hardware</MuiMenuItem>
                    <MuiMenuItem value="biometric">Biometric · face + fingerprint</MuiMenuItem>
                  </TextField>
                </Grid>
                <Grid item xs={12} md={3}>
                  <TextField
                    fullWidth
                    size="small"
                    type="number"
                    label="Standard monthly price (₹)"
                    value={createForm.standardMonthlyPrice}
                    onChange={(event) => setCreateForm((form) => ({ ...form, standardMonthlyPrice: event.target.value }))}
                    inputProps={{ min: 0, step: 1 }}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Gym owner login email"
                    type="email"
                    value={createForm.email}
                    onChange={(event) => setCreateForm((form) => ({ ...form, email: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12}>
                  <TextField
                    fullWidth
                    size="small"
                    type="password"
                    label="Temporary password (12+ characters)"
                    value={createForm.password}
                    onChange={(event) => setCreateForm((form) => ({ ...form, password: event.target.value }))}
                    sx={inputStyles}
                  />
                </Grid>
                <Grid item xs={12}>
                  <Stack direction="row" justifyContent="flex-end" spacing={1}>
                    <Button onClick={() => setCreateFormOpen(false)} sx={{ color: "#cbd5e1" }}>Cancel</Button>
                    <Button
                      onClick={createGym}
                      disabled={creatingGym || !createForm.gymName.trim() || !createForm.email.trim() || createForm.password.length < 12}
                      variant="contained"
                      sx={{ background: "#0284c7", "&:hover": { background: "#0369a1" } }}
                    >
                      {creatingGym ? "Creating..." : "Create gym + credentials"}
                    </Button>
                  </Stack>
                </Grid>
              </Grid>
            </CardContent>
          </Card>
        )}

        {loading ? (
          <Box sx={{ minHeight: 220, display: "grid", placeItems: "center" }}>
            <CircularProgress sx={{ color: "#38bdf8" }} />
          </Box>
        ) : filteredGyms.length === 0 ? (
          <Card sx={{ background: "rgba(15, 23, 42, .76)", border: "1px solid rgba(148, 163, 184, .15)", borderRadius: 3 }}>
            <CardContent sx={{ textAlign: "center", py: 6 }}>
              <Typography fontWeight={700}>{gyms.length ? "No gyms match that search." : "No gym workspaces yet."}</Typography>
              <Typography variant="body2" sx={{ color: "#94a3b8", mt: 1 }}>Create a gym and owner login using the button above.</Typography>
            </CardContent>
          </Card>
        ) : (
          <Grid container spacing={2}>
            {filteredGyms.map((gymItem) => (
              <Grid item xs={12} md={6} lg={4} key={gymItem.id}>
                <Card sx={{ height: "100%", color: "#e2e8f0", background: "rgba(15, 23, 42, .76)", border: "1px solid rgba(148, 163, 184, .15)", borderRadius: 3 }}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start" sx={{ mb: 1.5 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={750} noWrap>{gymItem.name}</Typography>
                        <Typography variant="caption" sx={{ color: "#94a3b8" }}>{gymItem.slug}</Typography>
                      </Box>
                      <Chip size="small" label={gymItem.subscription_status} sx={{ color: "#bae6fd", background: "rgba(14, 165, 233, .15)" }} />
                    </Stack>
                    <Typography variant="body2" sx={{ color: "#cbd5e1", mb: 0.5 }}>
                      Owner: {gymItem.owner_email || "No owner assigned"}
                    </Typography>
                    <Typography variant="body2" sx={{ color: "#94a3b8", mb: 2 }}>
                      {Number(gymItem.member_count || 0)} members
                      {gymItem.created_at ? ` · Created ${new Date(gymItem.created_at).toLocaleDateString()}` : ""}
                    </Typography>
                    <Stack spacing={1.5}>
                      <TextField
                        size="small"
                        label="Gym name"
                        value={gymItem.name}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, name: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="Owner login email"
                        type="email"
                        value={gymItem.owner_email || ""}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, owner_email: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="New owner password (leave blank to keep current)"
                        type="password"
                        value={gymItem.ownerPassword || ""}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, ownerPassword: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="Contact phone"
                        value={gymItem.contact_phone || ""}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, contact_phone: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="Contact email"
                        type="email"
                        value={gymItem.contact_email || ""}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, contact_email: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="Address"
                        value={gymItem.address || ""}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, address: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        size="small"
                        label="Timezone"
                        value={gymItem.timezone || "Asia/Kolkata"}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, timezone: event.target.value } : item))}
                        sx={inputStyles}
                      />
                      <TextField
                        select
                        size="small"
                        label="Subscription plan"
                        value={gymItem.subscription_plan}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, subscription_plan: event.target.value } : item))}
                        sx={inputStyles}
                      >
                        <MuiMenuItem value="standard">Standard · no biometric hardware</MuiMenuItem>
                        <MuiMenuItem value="biometric">Biometric · face + fingerprint</MuiMenuItem>
                      </TextField>
                      <TextField
                        size="small"
                        type="number"
                        label="Standard monthly price (₹)"
                        value={gymItem.standard_monthly_price ?? 0}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, standard_monthly_price: event.target.value } : item))}
                        inputProps={{ min: 0, max: 1000000, step: 1 }}
                        sx={inputStyles}
                      />
                      <TextField
                        select
                        size="small"
                        label="Subscription status"
                        value={gymItem.subscription_status}
                        onChange={(event) => setGyms((current) => current.map((item) => item.id === gymItem.id ? { ...item, subscription_status: event.target.value } : item))}
                        sx={inputStyles}
                      >
                        {["trialing", "active", "past_due", "cancelled", "suspended"].map((status) => <MuiMenuItem key={status} value={status}>{status.replace("_", " ")}</MuiMenuItem>)}
                      </TextField>
                      <Button
                        variant="contained"
                        onClick={() => saveGym(gymItem)}
                        disabled={savingId === gymItem.id}
                        startIcon={savingId === gymItem.id ? <CircularProgress size={16} color="inherit" /> : <Save />}
                        sx={{ mt: 0.5, background: "#0284c7", "&:hover": { background: "#0369a1" } }}
                      >
                        {savedId === gymItem.id ? "Saved" : "Save changes"}
                      </Button>
                      <Button
                        variant="outlined"
                        onClick={() => setDeviceOpenId((current) => current === gymItem.id ? "" : gymItem.id)}
                        startIcon={<Settings />}
                      >
                        {deviceOpenId === gymItem.id ? "Hide device settings" : "Configure biometric devices"}
                      </Button>
                    </Stack>
                    {deviceOpenId === gymItem.id && <GymDeviceEditor gymId={gymItem.id} />}
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </Box>
    </Box>
  );
}

function SubscriptionInvoiceReview() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");

  async function loadInvoices() {
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/platform/billing/invoices`);
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not load subscription payments.");
      setInvoices(data.invoices || []);
    } catch (loadError) {
      setError(loadError.message || "Could not load subscription payments.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadInvoices(); }, []);

  async function reviewInvoice(invoice, approved) {
    setSavingId(invoice.id);
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/platform/billing/invoices/${encodeURIComponent(invoice.id)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not review this payment.");
      await loadInvoices();
    } catch (reviewError) {
      setError(reviewError.message || "Could not review this payment.");
    } finally {
      setSavingId("");
    }
  }

  const pendingInvoices = invoices.filter((invoice) => ["awaiting_payment", "payment_submitted"].includes(invoice.status));
  return (
    <Card sx={{ mb:3, color:"#e2e8f0", background:"rgba(15, 23, 42, .76)", border:"1px solid rgba(148, 163, 184, .15)", borderRadius:3 }}>
      <CardContent>
        <Stack direction={{xs:"column",sm:"row"}} justifyContent="space-between" spacing={1} sx={{mb:1}}>
          <Box>
            <Typography variant="h6" fontWeight={750}>Subscription payment verification</Typography>
            <Typography variant="body2" sx={{color:"#94a3b8"}}>Approve only after confirming the payment has reached your account.</Typography>
          </Box>
          <Button size="small" onClick={loadInvoices} disabled={loading}>Refresh payments</Button>
        </Stack>
        {error && <Typography role="alert" color="error" sx={{mb:1}}>{error}</Typography>}
        {loading ? <CircularProgress size={22} /> : pendingInvoices.length === 0 ? (
          <Typography variant="body2" sx={{color:"#94a3b8",py:1}}>No payments awaiting verification.</Typography>
        ) : pendingInvoices.map((invoice) => (
          <Box key={invoice.id} sx={{display:"flex",alignItems:{xs:"stretch",sm:"center"},flexDirection:{xs:"column",sm:"row"},gap:1.5,py:1.2,borderTop:"1px solid rgba(148,163,184,.16)"}}>
            <Box sx={{flex:1,minWidth:0}}>
              <Typography fontWeight={750}>{invoice.gym_name} · ₹{Number(invoice.amount).toLocaleString("en-IN")}</Typography>
              <Typography variant="caption" sx={{color:"#94a3b8"}}>
                {invoice.plan} · {invoice.period_start} to {invoice.period_end} · {invoice.status.replace("_"," ")}
                {invoice.payment_reference ? ` · Ref: ${invoice.payment_reference}` : ""}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="contained" disabled={savingId===invoice.id} onClick={()=>reviewInvoice(invoice,true)}>Verify & activate</Button>
              <Button size="small" color="error" variant="outlined" disabled={savingId===invoice.id} onClick={()=>reviewInvoice(invoice,false)}>Reject</Button>
            </Stack>
          </Box>
        ))}
      </CardContent>
    </Card>
  );
}

/* eslint-disable react/prop-types */
function GymDeviceEditor({ gymId }) {
  const [devices, setDevices] = useState([]);
  const [device, setDevice] = useState({
    name: "",
    deviceType: "face_fingerprint",
    manufacturer: "",
    model: "",
    host: "",
    port: "4370",
    protocol: "https",
    username: "",
    secret: "",
    enabled: false,
    clearSecret: false,
  });
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadDevices() {
      setLoading(true);
      setError("");
      try {
        const response = await authFetch(`${API_URL}/api/platform/gyms/${encodeURIComponent(gymId)}/devices`);
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Could not load device settings.");
        if (active) setDevices(data.devices || []);
      } catch (loadError) {
        console.error("DEVICE CONFIG LOAD ERROR:", loadError);
        if (active) setError(loadError.message || "Could not load device settings.");
      } finally {
        if (active) setLoading(false);
      }
    }
    loadDevices();
    return () => { active = false; };
  }, [gymId]);

  function resetForm() {
    setDevice({
      name: "",
      deviceType: "face_fingerprint",
      manufacturer: "",
      model: "",
      host: "",
      port: "4370",
      protocol: "https",
      username: "",
      secret: "",
      enabled: false,
      clearSecret: false,
    });
    setEditingId("");
  }

  function editDevice(item) {
    setDevice({
      name: item.name,
      deviceType: item.deviceType,
      manufacturer: item.manufacturer || "",
      model: item.model || "",
      host: item.host,
      port: String(item.port),
      protocol: item.protocol,
      username: item.username || "",
      secret: "",
      enabled: item.enabled,
      clearSecret: false,
    });
    setEditingId(item.id);
  }

  async function saveDevice() {
    setSaving(true);
    setError("");
    try {
      const endpoint = `${API_URL}/api/platform/gyms/${encodeURIComponent(gymId)}/devices${editingId ? `/${encodeURIComponent(editingId)}` : ""}`;
      const response = await authFetch(endpoint, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...device, port: Number(device.port) }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save device settings.");
      setDevices((current) => editingId
        ? current.map((item) => item.id === editingId ? data.device : item)
        : [data.device, ...current]);
      resetForm();
    } catch (saveError) {
      console.error("DEVICE CONFIG SAVE ERROR:", saveError);
      setError(saveError.message || "Could not save device settings.");
    } finally {
      setSaving(false);
    }
  }

  async function removeDevice(id) {
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/platform/gyms/${encodeURIComponent(gymId)}/devices/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not remove device configuration.");
      setDevices((current) => current.filter((item) => item.id !== id));
      if (editingId === id) resetForm();
    } catch (removeError) {
      console.error("DEVICE CONFIG DELETE ERROR:", removeError);
      setError(removeError.message || "Could not remove device configuration.");
    }
  }

  const setField = (field) => (event) => {
    const value = field === "enabled" || field === "clearSecret" ? event.target.checked : event.target.value;
    setDevice((current) => ({ ...current, [field]: value }));
  };

  return (
    <Box sx={{ mt: 2, pt: 2, borderTop: "1px solid #e2e8f0" }}>
      <Typography fontWeight={800}>Biometric device connection details</Typography>
      <Typography variant="body2" sx={{ mt: 0.5, mb: 1.5, color: "#475569" }}>
        Saved configuration only. Connection remains unverified until the device vendor/model protocol is integrated. Use HTTPS for networked devices.
      </Typography>
      {loading ? <CircularProgress size={22} /> : devices.length === 0 ? (
        <Typography variant="body2" sx={{ mb: 1.5, color: "#475569" }}>No devices configured.</Typography>
      ) : (
        <Stack spacing={1} sx={{ mb: 2 }}>
          {devices.map((item) => (
            <Stack key={item.id} direction={{ xs: "column", sm: "row" }} alignItems={{ xs: "stretch", sm: "center" }} justifyContent="space-between" spacing={1} sx={{ p: 1.25, border: "1px solid #e2e8f0", borderRadius: 2 }}>
              <Box>
                <Typography variant="body2" fontWeight={700}>{item.name} · {item.connectionStatus}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.manufacturer || "Manufacturer not set"} {item.model ? ` ${item.model}` : ""} · {item.protocol}://{item.host}:{item.port}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1}>
                <Button size="small" startIcon={<Edit />} onClick={() => editDevice(item)}>Edit</Button>
                <Button size="small" color="error" startIcon={<DeleteIcon />} onClick={() => removeDevice(item.id)}>Remove</Button>
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
      <Grid container spacing={1}>
        <Grid item xs={12}>
          <TextField fullWidth size="small" label="Device name" value={device.name} onChange={setField("name")} />
        </Grid>
        <Grid item xs={12}>
          <TextField select fullWidth size="small" label="Biometric type" value={device.deviceType} onChange={setField("deviceType")}>
            <MuiMenuItem value="face">Face recognition</MuiMenuItem>
            <MuiMenuItem value="fingerprint">Fingerprint</MuiMenuItem>
            <MuiMenuItem value="face_fingerprint">Face + fingerprint</MuiMenuItem>
          </TextField>
        </Grid>
        <Grid item xs={6}>
          <TextField fullWidth size="small" label="Manufacturer" value={device.manufacturer} onChange={setField("manufacturer")} />
        </Grid>
        <Grid item xs={6}>
          <TextField fullWidth size="small" label="Model" value={device.model} onChange={setField("model")} />
        </Grid>
        <Grid item xs={8}>
          <TextField fullWidth size="small" label="Host or cloud IP" value={device.host} onChange={setField("host")} />
        </Grid>
        <Grid item xs={4}>
          <TextField fullWidth size="small" type="number" label="Port" value={device.port} onChange={setField("port")} inputProps={{ min: 1, max: 65535 }} />
        </Grid>
        <Grid item xs={12}>
          <TextField select fullWidth size="small" label="Protocol" value={device.protocol} onChange={setField("protocol")}>
            <MuiMenuItem value="https">HTTPS (recommended)</MuiMenuItem>
            <MuiMenuItem value="http">HTTP (local network only)</MuiMenuItem>
            <MuiMenuItem value="tcp">TCP</MuiMenuItem>
          </TextField>
        </Grid>
        <Grid item xs={12}>
          <TextField fullWidth size="small" label="Device username (optional)" value={device.username} onChange={setField("username")} />
        </Grid>
        <Grid item xs={12}>
          <TextField fullWidth size="small" type="password" autoComplete="new-password" label={editingId ? "New device password (leave blank to keep saved)" : "Device password / secret"} value={device.secret} onChange={setField("secret")} />
        </Grid>
        <Grid item xs={12}>
          <FormControlLabel control={<Checkbox checked={device.enabled} onChange={setField("enabled")} />} label="Enabled (configuration only; not a verified connection)" />
          {editingId && devices.find((item) => item.id === editingId)?.hasCredentials && (
            <FormControlLabel control={<Checkbox checked={device.clearSecret} onChange={setField("clearSecret")} />} label="Remove saved device password" />
          )}
        </Grid>
        {error && <Grid item xs={12}><Typography role="alert" color="error">{error}</Typography></Grid>}
        <Grid item xs={12}>
          <Stack direction="row" spacing={1}>
            <Button variant="contained" onClick={saveDevice} disabled={saving || loading || !device.name.trim() || !device.host.trim()}>
              {saving ? "Saving..." : editingId ? "Update device" : "Add device"}
            </Button>
            {editingId && <Button onClick={resetForm}>Cancel</Button>}
          </Stack>
        </Grid>
      </Grid>
    </Box>
  );
}
/* eslint-enable react/prop-types */

/* =========================================================
   LOGIN SCREEN
========================================================= */

// eslint-disable-next-line react/prop-types
function LoginScreen({ onLogin, portal, accessNotice }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit() {
    setError("");

    if (!email.trim()) {
      setError("Please enter your email.");
      return;
    }

    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/api/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Invalid login.");
      }

      if (!data.token) {
        throw new Error("The server did not create a login session. Please try again.");
      }

      if (portal === "super-admin" && !data.isPlatformAdmin) {
        throw new Error("This account is not authorized for Super Admin. Contact the platform administrator.");
      }
      if (portal === "gym" && !data.gym) {
        throw new Error("This account has no gym workspace assigned. Contact the platform administrator.");
      }

      storeToken(data.token, data.refreshToken);
      setPassword("");
      onLogin(data);
    } catch (error) {
      console.error("LOGIN ERROR:", error);

      setError(
        error.message || "Login failed."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === "Enter") {
      handleSubmit();
    }
  }

  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: "#f5f6fa",
        px: 2,
      }}
    >
      <Card
        sx={{
          width: "100%",
          maxWidth: 430,
          borderRadius: 4,
          boxShadow:
            "0 15px 50px rgba(0,0,0,0.12)",
        }}
      >
        <CardContent sx={{ p: 5 }}>
          <Box
            sx={{
              textAlign: "center",
              mb: 4,
            }}
          >
            <Avatar
              sx={{
                width: 75,
                height: 75,
                mx: "auto",
                mb: 2,
                bgcolor: "#1976d2",
              }}
            >
              <Lock fontSize="large" />
            </Avatar>

            <Typography
              variant="h5"
              fontWeight={900}
              sx={{ fontSize: { xs: 21, sm: 25 }, letterSpacing: 0.5 }}
            >
              Universal Gym Management
            </Typography>

            <Typography
              color="text.secondary"
              sx={{ mt: 1 }}
            >
              {portal === "super-admin"
                ? "Super Admin sign in · authorized accounts only"
                : "Gym admin sign in"} · by BondTech
            </Typography>
          </Box>

          <TextField
            fullWidth
            label={portal === "super-admin" ? "Super Admin email" : "Owner email"}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
            sx={{ mb: 2 }}
          />

          <TextField
            fullWidth
            label="Password"
            type={
              showPassword
                ? "text"
                : "password"
            }
            value={password}
            onChange={(e) =>
              setPassword(e.target.value)
            }
            onKeyDown={handleKeyDown}
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    onClick={() =>
                      setShowPassword(
                        (value) => !value
                      )
                    }
                    edge="end"
                  >
                    {showPassword ? (
                      <VisibilityOff />
                    ) : (
                      <Visibility />
                    )}
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />

          {accessNotice && (
            <Box sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: "#fff3e0", color: "#e65100" }}>
              <Typography variant="body2">{accessNotice}</Typography>
            </Box>
          )}

          {error && (
            <Box
              sx={{
                mt: 2,
                p: 1.5,
                borderRadius: 2,
                bgcolor: "#ffebee",
                color: "#c62828",
              }}
            >
              <Typography variant="body2">
                {error}
              </Typography>
            </Box>
          )}

          <Button
            fullWidth
            variant="contained"
            size="large"
            onClick={handleSubmit}
            disabled={loading}
            sx={{
              mt: 3,
              py: 1.5,
              borderRadius: 2,
              textTransform: "none",
              fontSize: 16,
              fontWeight: "bold",
            }}
          >
            {loading ? "Please wait..." : "Sign in"}
          </Button>

          <Typography
            variant="caption"
            color="text.secondary"
            sx={{
              display: "block",
              textAlign: "center",
              mt: 3,
            }}
          >
            Member, payment and registration data is isolated by gym workspace.
          </Typography>
        </CardContent>
      </Card>
    </Box>
  );
}

/* eslint-disable react/prop-types */
function GymSettings({ gym, onGymUpdated }) {
  const [profile, setProfile] = useState({
    name: gym?.name || "",
    contactPhone: gym?.contact_phone || "",
    contactEmail: gym?.contact_email || "",
    address: gym?.address || "",
    timezone: gym?.timezone || "Asia/Kolkata",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setProfile({
      name: gym?.name || "",
      contactPhone: gym?.contact_phone || "",
      contactEmail: gym?.contact_email || "",
      address: gym?.address || "",
      timezone: gym?.timezone || "Asia/Kolkata",
    });
  }, [gym]);

  async function saveSettings() {
    setError("");
    setSaved(false);
    setSaving(true);
    try {
      const response = await authFetch(`${API_URL}/api/gym`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not save gym settings.");
      }
      onGymUpdated(data.gym);
      setSaved(true);
    } catch (saveError) {
      console.error("SAVE GYM SETTINGS ERROR:", saveError);
      setError(saveError.message || "Could not save gym settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Typography sx={{ fontSize: { xs: 26, md: 34 }, fontWeight: 950 }}>Gym settings</Typography>
      <Typography sx={{ color: "#94a3b8", mt: 0.5, mb: 3 }}>
        Manage this workspace. Add new members from the dashboard or with the owner-only assistant.
      </Typography>
      <Card sx={{ bgcolor: "#fff", color: "#1e293b", border: "1px solid #e2e8f0", borderRadius: 3 }}>
        <CardContent sx={{ p: { xs: 2, md: 3 } }}>
          <Typography sx={{ fontWeight: 900, mb: 2 }}>Workspace profile</Typography>
          <Stack spacing={2}>
            <TextField fullWidth label="Gym name" value={profile.name} onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))} />
            <TextField fullWidth label="Contact phone" value={profile.contactPhone} onChange={(event) => setProfile((current) => ({ ...current, contactPhone: event.target.value }))} />
            <TextField fullWidth type="email" label="Contact email" value={profile.contactEmail} onChange={(event) => setProfile((current) => ({ ...current, contactEmail: event.target.value }))} />
            <TextField fullWidth label="Address" value={profile.address} onChange={(event) => setProfile((current) => ({ ...current, address: event.target.value }))} />
            <TextField fullWidth label="Timezone" value={profile.timezone} onChange={(event) => setProfile((current) => ({ ...current, timezone: event.target.value }))} />
            <Typography sx={{ color: "#94a3b8", fontSize: 13 }}>
              Subscription and biometric device settings are managed by BondTech Super Admin. Online customer registration is disabled.
            </Typography>
            <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
              <Chip label={`Plan: ${gym?.subscription_plan === "biometric" ? "Biometric · face + fingerprint" : "Standard · no biometric hardware"}`} />
              <Chip label={`Status: ${gym?.subscription_status || "trialing"}`} color="success" variant="outlined" />
            </Box>
            {error && <Typography role="alert" sx={{ color: "#fb7185" }}>{error}</Typography>}
            {saved && <Typography role="status" sx={{ color: "#4ade80" }}>Settings saved.</Typography>}
            <Button variant="contained" onClick={saveSettings} disabled={saving || !profile.name.trim()} sx={{ alignSelf: "flex-start", textTransform: "none" }}>
              {saving ? "Saving..." : "Save workspace"}
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
/* eslint-enable react/prop-types */

/* =========================================================
   LOADING
========================================================= */

function LoadingScreen() {
  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: "#f5f6fa",
      }}
    >
      <Typography
        variant="h6"
        color="text.secondary"
      >
        Checking login...
      </Typography>
    </Box>
  );
}

/* =========================================================
   GYM DASHBOARD
========================================================= */

function GymDashboard({ gym, onGymUpdated, onLogout }) {
  const getLocalToday = () => {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const [today, setToday] = useState(getLocalToday);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [excelError, setExcelError] = useState("");

  useEffect(() => {
    const updateToday = () => setToday(getLocalToday());
    const timer = setInterval(updateToday, 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const showBilling = () => setPage("Billing");
    window.addEventListener("gym-subscription-required", showBilling);
    return () => window.removeEventListener("gym-subscription-required", showBilling);
  }, []);

  const [page, setPage] =
    useState(gym?.subscription_locked ? "Billing" : "Dashboard");
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [members, setMembers] =
    useState([]);
    const [registrationRequests, setRegistrationRequests] = useState([]);
  const [expiredMembers, setExpiredMembers] = useState([]);
  const [selectedMember, setSelectedMember] = useState(null);
  const [openEditMember, setOpenEditMember] = useState(false);
  const [savingEditMember, setSavingEditMember] = useState(false);
  const [editMemberForm, setEditMemberForm] = useState({
    memberId: "", name: "", phone: "", email: "", gender: "", plan: "Monthly", joiningDate: "",
    expiryDate: "", planFee: "0", feeReceived: "0", paymentMethod: "",
    paymentStatus: "Pending", paymentCompleted: false, paymentDate: "", transactionId: "", paymentAmount: "0",
    status: "Active",
  });

  const [openRenewMember, setOpenRenewMember] =
    useState(false);

  const [renewForm, setRenewForm] = useState({
    plan: "Monthly",
    amount: "1700",
    paymentMethod: "UPI",
    paymentDate: today,
  });

  const [search, setSearch] =
    useState("");

  const [openAddMember, setOpenAddMember] =
    useState(false);
  const [openMemberBot, setOpenMemberBot] =
    useState(false);

  const [nextMemberId, setNextMemberId] =
    useState("GYM-00001");

  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    gender: "",
    plan: "Monthly",
    joiningDate: today,
    planFee: "1700",
    feeReceived: "0",
    paymentMethod: "",
    paymentStatus: "Pending",
    photo: "",
  });

  async function exportGymMembers() {
    setExcelError("");
    setExportingExcel(true);
    try {
      await downloadExcelFile(`${API_URL}/api/gym/export.xlsx`, "gym-members.xlsx");
    } catch (exportError) {
      console.error("GYM MEMBER EXPORT ERROR:", exportError);
      setExcelError(exportError.message || "Could not download the member export.");
    } finally {
      setExportingExcel(false);
    }
  }

  /* =======================================================
     WHATSAPP STATE
  ======================================================= */

  const [selectedWhatsAppMembers, setSelectedWhatsAppMembers] =
    useState([]);

  const [whatsappMessage, setWhatsappMessage] =
    useState(
      "Hello {name},\n\nYour gym membership ({id}) will expire on {expiry}.\n\nPlease contact the gym for renewal.\n\nThank you!"
    );

  const [whatsappFilter, setWhatsappFilter] =
    useState("All");

  /* =======================================================
     LOAD MEMBERS
  ======================================================= */

  async function loadMembers() {
    try {
      const response = await authFetch(
        `${API_URL}/api/members`
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error ||
            "Failed to load members"
        );
      }

      setMembers(data.members || []);
    } catch (error) {
      console.error(
        "LOAD MEMBERS ERROR:",
        error
      );

      alert(
        "Could not load members.\n\nMake sure server.cjs is running."
      );
    }
  }


  async function loadRegistrationRequests() {
    try {
      const response = await authFetch(
        `${API_URL}/api/registration-requests`
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Failed to load registration requests"
        );
      }

      setRegistrationRequests(data.requests || []);
    } catch (error) {
      console.error("LOAD REGISTRATION REQUESTS ERROR:", error);
      alert(`Could not load registration requests.\n\n${error.message}`);
    }
  }

  async function loadExpiredMembers() {
    try {
      const response = await authFetch(
        `${API_URL}/api/expired-members`
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error ||
          "Failed to load expired members"
        );
      }

      setExpiredMembers(
        data.members || []
      );
    } catch (error) {
      console.error(
        "LOAD EXPIRED MEMBERS ERROR:",
        error
      );
    }
  }

  async function approveRegistrationRequest(request) {
    try {
      const requestId = request.requestId;

      if (!requestId) {
        throw new Error("Registration requestId is missing.");
      }

      const response = await authFetch(
        `${API_URL}/api/registration-requests/${encodeURIComponent(
          requestId
        )}/approve`,
        { method: "POST" }
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Failed to approve registration"
        );
      }

      await loadRegistrationRequests();
      await loadMembers();
      await loadExpiredMembers();
      await loadNextMemberId();

      alert(`${request.name} approved successfully.`);
    } catch (error) {
      console.error("APPROVE REGISTRATION ERROR:", error);
      alert(`Could not approve registration.\n\n${error.message}`);
    }
  }

  async function rejectRegistrationRequest(request) {
    const confirmed = window.confirm(
      `Reject this registration?\n\n` +
      `Name: ${request.name}\n` +
      `Phone: ${request.phone}`
    );

    if (!confirmed) return;

    try {
      const requestId = request.requestId;

      if (!requestId) {
        throw new Error("Registration requestId is missing.");
      }

      const response = await authFetch(
        `${API_URL}/api/registration-requests/${encodeURIComponent(
          requestId
        )}/reject`,
        { method: "POST" }
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Failed to reject registration"
        );
      }

      await loadRegistrationRequests();
      alert(`${request.name}'s registration rejected.`);
    } catch (error) {
      console.error("REJECT REGISTRATION ERROR:", error);
      alert(`Could not reject registration.\n\n${error.message}`);
    }
  }

  /* =======================================================
     LOAD NEXT MEMBER ID
  ======================================================= */

  async function loadNextMemberId() {
    try {
      const response = await authFetch(
        `${API_URL}/api/next-member-id`
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error ||
            "Failed to get next member ID"
        );
      }

      setNextMemberId(data.id);
    } catch (error) {
      console.error(
        "NEXT ID ERROR:",
        error
      );
    }
  }

  /* =======================================================
     SESSION EXPIRED
  ======================================================= */

  function handleSessionExpired() {
    removeToken();

    alert(
      "Your admin session has expired. Please login again."
    );

    onLogout();
  }

  /* =======================================================
     LOGOUT
  ======================================================= */

  async function handleLogout() {
    const confirmed = window.confirm(
      "Are you sure you want to logout?"
    );

    if (!confirmed) return;

    try {
      await authFetch(
        `${API_URL}/api/logout`,
        {
          method: "POST",
        }
      );
    } catch (error) {
      console.error(
        "LOGOUT ERROR:",
        error
      );
    }

    removeToken();
    onLogout();
  }

  /* =======================================================
     INITIAL LOAD
  ======================================================= */
useEffect(() => {
  loadMembers();
  loadNextMemberId();
  loadRegistrationRequests();
  loadExpiredMembers();
}, []);
  /* =======================================================
     EXPIRY DATE
  ======================================================= */

  const expiryDate = getExpiryDate(
    form.joiningDate,
    form.plan
  );

  /* =======================================================
     MEMBER STATUS
  ======================================================= */

  const membersWithCorrectStatus = useMemo(() => {
    const todayDate = new Date(
      `${today}T00:00:00`
    );

    return members.map((member) => {
      if (!member.expiryDate) {
        return {
          ...member,
          status:
            member.status || "Active",
        };
      }

      const expiry = new Date(
        `${member.expiryDate}T00:00:00`
      );

      return {
        ...member,
        status:
          expiry < todayDate
            ? "Expired"
            : "Active",
      };
    });
  }, [members, today]);

  /* =======================================================
     SEARCH
  ======================================================= */

  const filteredMembers = useMemo(() => {
    const value = search
      .trim()
      .toLowerCase();

    if (!value) {
      return membersWithCorrectStatus;
    }

    return membersWithCorrectStatus.filter(
      (member) =>
        String(member.id || "")
          .toLowerCase()
          .includes(value) ||
        String(member.name || "")
          .toLowerCase()
          .includes(value) ||
        String(member.phone || "")
          .toLowerCase()
            .includes(value)
    );
  }, [
    membersWithCorrectStatus,
    search,
  ]);

  /* =======================================================
     STATISTICS
  ======================================================= */

  const activeMembers =
    membersWithCorrectStatus.filter(
      (member) =>
        member.status === "Active"
    ).length;

  const expiredMembersCount =
    membersWithCorrectStatus.filter(
      (member) =>
        member.status === "Expired"
    ).length;

  const expiringSoonList =
    membersWithCorrectStatus.filter(
      (member) => {
        if (
          !member.expiryDate ||
          member.status === "Expired"
        ) {
          return false;
        }

        const todayDate = new Date(
          `${today}T00:00:00`
        );

        const expiry = new Date(
          `${member.expiryDate}T00:00:00`
        );

        const difference =
          (expiry - todayDate) /
          (1000 * 60 * 60 * 24);

        return (
          difference >= 0 &&
          difference <= 3
        );
      }
    );

  const expiringSoon =
    expiringSoonList.length;

  const expiredMemberList =
    expiredMembers;

  /* =======================================================
     WHATSAPP MEMBERS
  ======================================================= */

  const whatsappMembers = useMemo(() => {
    if (whatsappFilter === "Expired") {
      return membersWithCorrectStatus.filter(
        (member) =>
          member.status === "Expired"
      );
    }

    if (whatsappFilter === "Expiring") {
      return membersWithCorrectStatus.filter(
        (member) =>
          expiringSoonList.some(
            (item) =>
              item.id === member.id
          )
      );
    }

    if (whatsappFilter === "Active") {
      return membersWithCorrectStatus.filter(
        (member) =>
          member.status === "Active"
      );
    }

    return membersWithCorrectStatus;
  }, [
    whatsappFilter,
    membersWithCorrectStatus,
    expiringSoonList,
  ]);

  /* =======================================================
     WHATSAPP SELECT
  ======================================================= */

  function toggleWhatsAppMember(memberId) {
    setSelectedWhatsAppMembers(
      (current) => {
        if (current.includes(memberId)) {
          return current.filter(
            (id) => id !== memberId
          );
        }

        return [...current, memberId];
      }
    );
  }

  function selectAllWhatsApp() {
    setSelectedWhatsAppMembers(
      whatsappMembers.map(
        (member) => member.id
      )
    );
  }

  function clearWhatsAppSelection() {
    setSelectedWhatsAppMembers([]);
  }

  function isWhatsAppSelected(memberId) {
    return selectedWhatsAppMembers.includes(
      memberId
    );
  }

  /* =======================================================
     SEND WHATSAPP
  ======================================================= */

  function sendWhatsAppMessage(member) {
    const number = getWhatsAppNumber(
      member.phone
    );

    if (!number) {
      alert(
        `${member.name} does not have a valid phone number.`
      );
      return;
    }

    const message =
      prepareWhatsAppMessage(
        whatsappMessage,
        member
      );

    const url =
      `https://wa.me/${number}?text=` +
      encodeURIComponent(message);

    window.open(
      url,
      "_blank",
      "noopener,noreferrer"
    );
  }

  function sendToSelectedWhatsApp() {
    const selected = membersWithCorrectStatus.filter(
      (member) =>
        selectedWhatsAppMembers.includes(
          member.id
        )
    );

    if (selected.length === 0) {
      alert(
        "Please select at least one member."
      );
      return;
    }

    if (!whatsappMessage.trim()) {
      alert(
        "Please write a WhatsApp message."
      );
      return;
    }

    /*
      Open each selected member in a separate
      WhatsApp tab.

      Browser popup blockers can restrict multiple
      tabs, so user may need to allow popups.
    */

    selected.forEach((member, index) => {
      setTimeout(() => {
        sendWhatsAppMessage(member);
      }, index * 500);
    });
  }

  /* =======================================================
     FORM UPDATE
  ======================================================= */

  function updateForm(field, value) {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  /* =======================================================
     PHOTO
  ======================================================= */

  function handlePhoto(event) {
    const file =
      event.target.files?.[0];

    if (!file) return;

    const reader =
      new FileReader();

    reader.onload = () => {
      updateForm(
        "photo",
        reader.result
      );
    };

    reader.readAsDataURL(file);
  }

  /* =======================================================
     RESET FORM
  ======================================================= */

  function resetForm() {
    setForm({
      name: "",
      phone: "",
      email: "",
      gender: "",
      plan: "Monthly",
      joiningDate: today,
      planFee: "1700",
      feeReceived: "0",
      paymentMethod: "",
      paymentStatus: "Pending",
      photo: "",
    });
  }

  /* =======================================================
     OPEN ADD MEMBER
  ======================================================= */

  async function openAddMemberDialog() {
    await loadNextMemberId();

    resetForm();

    setOpenAddMember(true);
  }

  /* =======================================================
     REGISTER MEMBER
  ======================================================= */

  async function handleRegister() {
    if (!form.name.trim()) {
      alert(
        "Please enter the member name."
      );
      return;
    }

    if (!form.phone.trim()) {
      alert(
        "Please enter the phone number."
      );
      return;
    }
    if (!form.gender) {
      alert("Please select Male or Female for the member.");
      return;
    }
    if (form.paymentStatus !== "Pending" && !form.paymentMethod) {
      alert("Select UPI or Cash for a received payment.");
      return;
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      alert("Please enter a valid member email address.");
      return;
    }

    const newMember = {
      name:
        form.name.trim(),

      phone:
        form.phone.trim(),

      email:
        form.email.trim().toLowerCase(),

      gender:
        form.gender,

      plan:
        form.plan,

      joiningDate:
        form.joiningDate,

      expiryDate,

      planFee:
        Number(form.planFee) || 0,

      feeReceived:
        Number(form.feeReceived) || 0,

      paymentMethod:
        form.paymentMethod,

      paymentStatus:
        form.paymentStatus,

      paymentCompleted:
        form.paymentStatus === "Paid",

      paymentDate:
        form.joiningDate,

      status: "Active",

      photo:
        form.photo || "",
    };

    try {
      const response = await authFetch(
        `${API_URL}/api/members`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify(
            newMember
          ),
        }
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.error ||
            "Failed to save member"
        );
      }

      await loadMembers();
      await loadNextMemberId();

      setOpenAddMember(false);

      resetForm();

      setPage("Members");

      const emailMessage = data.invoiceEmail?.status === "sent"
        ? ` Invoice emailed to ${data.invoiceEmail.recipient}.`
        : data.invoiceEmail?.status === "not_configured"
          ? " Member added, but invoice email was not sent: configure SMTP in the server environment."
          : data.invoiceEmail?.status === "failed"
            ? " Member added, but invoice email failed. Check the server mail configuration/logs."
            : " Member added without an email address; no invoice email was sent.";
      alert(
        `${data.id} registered successfully!${emailMessage}`
      );
    } catch (error) {
      console.error(
        "REGISTER ERROR:",
        error
      );

      alert(
        `Could not save member.\n\n${error.message}`
      );
    }
  }

  async function registerMemberFromBot(member) {
    const response = await authFetch(`${API_URL}/api/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(member),
    });
    if (response.status === 401) {
      handleSessionExpired();
      throw new Error("Your session expired. Sign in again to add this member.");
    }

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.error || "Could not add this member.");
    }

    await loadMembers();
    await loadNextMemberId();
    setPage("Members");
    return data;
  }

  /* =======================================================
     EDIT MEMBER
  ======================================================= */

  function openMemberEditor(member) {
    if (!member) return;
    setEditMemberForm({
      memberId: String(member.id || member.memberId || ""),
      name: member.name || "", phone: member.phone || "", email: member.email || "", gender: member.gender || "", plan: member.plan || "Monthly",
      joiningDate: member.joiningDate || "", expiryDate: member.expiryDate || "",
      planFee: String(member.planFee ?? 0), feeReceived: String(member.feeReceived ?? 0),
      paymentMethod: member.paymentMethod || "", paymentStatus: member.paymentStatus || "Pending", transactionId: member.transactionId || member.utr || member.paymentTransactionId || "", paymentAmount: String(member.paymentAmount ?? member.planFee ?? 0),
      paymentCompleted: member.paymentCompleted === true || String(member.paymentCompleted).toLowerCase() === "true",
      paymentDate: member.paymentDate || "", status: member.status || "Active",
    });
    setOpenEditMember(true);
  }

  function updateEditMemberForm(field, value) {
    setEditMemberForm((current) => ({ ...current, [field]: value }));
  }

  async function handleUpdateMember() {
    if (!selectedMember) return;
    if (!editMemberForm.name.trim()) { alert("Please enter the member name."); return; }
    const normalizedPhone = String(editMemberForm.phone ?? "")
      .replace(/\D/g, "")
      .slice(0, 10);

    if (normalizedPhone && !/^\d{10}$/.test(normalizedPhone)) {
      alert("Phone number must contain exactly 10 digits."); return;
    }

    const payload = {
      ...editMemberForm,
      phone: normalizedPhone,
    };

    setSavingEditMember(true);
    try {
      const response = await authFetch(
        `${API_URL}/api/members/${encodeURIComponent(selectedMember.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (response.status === 401) { handleSessionExpired(); return; }
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Failed to update member.");
      setSelectedMember(data.member);
      setOpenEditMember(false);
      await loadMembers();
      await loadNextMemberId();
    } catch (error) {
      console.error("UPDATE MEMBER ERROR:", error);
      alert(`Could not update member.\n\n${error.message}`);
    } finally { setSavingEditMember(false); }
  }

  /* =======================================================
     DELETE MEMBER
  ======================================================= */

  async function handleDeleteMember(
    member
  ) {
    const confirmed =
      window.confirm(
        `Are you sure you want to delete this member?\n\n` +
          `Member ID: ${member.id}\n` +
          `Name: ${member.name}\n\n` +
          `This will permanently remove the member from this gym workspace.`
      );

    if (!confirmed) return;

    try {
      const response =
        await authFetch(
          `${API_URL}/api/members/${encodeURIComponent(
            member.id
          )}`,
          {
            method: "DELETE",
          }
        );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.error ||
            "Failed to delete member"
        );
      }

      setSelectedWhatsAppMembers(
        (current) =>
          current.filter(
            (id) =>
              id !== member.id
          )
      );

      await loadMembers();
      await loadNextMemberId();

      alert(
        `${member.id} deleted successfully.`
      );
    } catch (error) {
      console.error(
        "DELETE MEMBER ERROR:",
        error
      );

      alert(
        `Could not delete member.\n\n${error.message}`
      );
    }
  }

  /* =======================================================
     MANUAL MEMBERSHIP RENEWAL
  ======================================================= */

  async function handleRenewMembership() {
    if (!selectedMember) return;

    const amount = Number(renewForm.amount) || 0;

    if (amount <= 0) {
      alert("Please enter the renewal amount.");
      return;
    }

    try {
      const response = await authFetch(
        `${API_URL}/api/members/${encodeURIComponent(
          selectedMember.id
        )}/renew`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            plan: renewForm.plan,
            amount,
            paymentMethod: renewForm.paymentMethod,
            paymentDate:
              renewForm.paymentDate || today,
          }),
        }
      );

      if (response.status === 401) {
        handleSessionExpired();
        return;
      }

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Failed to renew membership."
        );
      }

      setSelectedMember(data.member);
      setOpenRenewMember(false);

      await loadMembers();

      alert(
        `${data.member.id} renewed successfully until ${data.member.expiryDate}.`
      );
    } catch (error) {
      console.error(
        "RENEW MEMBERSHIP ERROR:",
        error
      );

      alert(
        `Could not renew membership.\n\n${error.message}`
      );
    }
  }

  /* =======================================================
     PLAN CHANGE
  ======================================================= */

  function handlePlanChange(plan) {
    const fees = {
      Monthly: "1700",
      Quarterly: "4500",
      "Half Year": "8000",
      Yearly: "13999",
    };

    setForm((current) => ({
      ...current,
      plan,
      planFee:
        fees[plan] || "0",
      feeReceived:
        current.paymentStatus === "Pending"
          ? "0"
          : fees[plan] || "0",
    }));
  }

  const dashboardDate = new Date(`${today}T00:00:00`);
  const previousMonthDate = new Date(
    dashboardDate.getFullYear(),
    dashboardDate.getMonth() - 1,
    1
  );
  const previousMonthDays = new Date(
    dashboardDate.getFullYear(),
    dashboardDate.getMonth(),
    0
  ).getDate();
  const previousMonthComparisonDate = new Date(
    dashboardDate.getFullYear(),
    dashboardDate.getMonth() - 1,
    Math.min(dashboardDate.getDate(), previousMonthDays)
  );
  const formatDateKey = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  const currentMonthStart = `${today.slice(0, 7)}-01`;
  const previousMonthStart = formatDateKey(previousMonthDate);
  const previousMonthEndKey = formatDateKey(previousMonthComparisonDate);
  const newThisMonth = membersWithCorrectStatus.filter((member) =>
    member.joiningDate >= currentMonthStart && member.joiningDate <= today
  ).length;
  const newLastMonth = membersWithCorrectStatus.filter((member) =>
    member.joiningDate >= previousMonthStart && member.joiningDate <= previousMonthEndKey
  ).length;
  const totalMembersLastMonth = membersWithCorrectStatus.filter((member) =>
    member.joiningDate && member.joiningDate <= previousMonthEndKey
  ).length;
  const activeMembersLastMonth = membersWithCorrectStatus.filter((member) =>
    member.joiningDate &&
    member.joiningDate <= previousMonthEndKey &&
    (!member.expiryDate || member.expiryDate >= previousMonthEndKey)
  ).length;
  const totalGrowth = getMonthGrowth(members.length, totalMembersLastMonth);
  const activeGrowth = getMonthGrowth(activeMembers, activeMembersLastMonth);
  const newJoinsGrowth = getMonthGrowth(newThisMonth, newLastMonth);

  const monthlyRevenue = membersWithCorrectStatus.reduce((sum, member) => {
    const d = member.paymentDate ? new Date(`${member.paymentDate}T00:00:00`) : null;
    if (!d || Number.isNaN(d.getTime())) return sum;
    if (
      d.getMonth() !== dashboardDate.getMonth() ||
      d.getFullYear() !== dashboardDate.getFullYear()
    ) return sum;
    return sum + (Number(member.feeReceived) || 0);
  }, 0);

  const planStats = [
    "Monthly",
    "Quarterly",
    "Half Year",
    "Yearly",
  ].map((plan) => ({
    plan,
    count: membersWithCorrectStatus.filter((member) => member.plan === plan).length,
  }));

  const maxPlanCount = Math.max(1, ...planStats.map((item) => item.count));

  /* =======================================================
     CUBOID FITNESS — COMMAND CENTER
  ======================================================= */

  return (
    <Box
      className="cuboid-app"
      sx={{
        minHeight: "100vh",
        width: "100%",
        bgcolor: "#050812",
        color: "#e5e7eb",
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "row",
      }}
    >
      <style>{`
        @keyframes cuboidFloat { 0%,100%{transform:translateY(0) rotate(0deg)} 50%{transform:translateY(-14px) rotate(5deg)} }
        @keyframes cuboidPulse { 0%,100%{opacity:.35;box-shadow:0 0 18px rgba(139,92,246,.18)} 50%{opacity:1;box-shadow:0 0 38px rgba(139,92,246,.55)} }
        @keyframes cuboidScan { 0%{transform:translateX(-110%)} 100%{transform:translateX(500%)} }
        @keyframes cuboidRise { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
        @keyframes cuboidGlow { 0%,100%{filter:drop-shadow(0 0 5px rgba(56,189,248,.15))} 50%{filter:drop-shadow(0 0 16px rgba(56,189,248,.5))} }
        .cuboid-card{position:relative;overflow:hidden;animation:cuboidRise .55s ease both}
        .cuboid-card:after{content:"";position:absolute;left:-25%;top:0;width:12%;height:100%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.045),transparent);transform:skewX(-18deg);animation:cuboidScan 7s linear infinite;pointer-events:none}
        .cuboid-hover{transition:transform .25s ease,border-color .25s ease,box-shadow .25s ease}
        .cuboid-hover:hover{transform:translateY(-4px);border-color:rgba(129,92,246,.65)!important;box-shadow:0 18px 45px rgba(0,0,0,.28),0 0 30px rgba(129,92,246,.10)!important}
        .cuboid-grid{background-image:linear-gradient(rgba(148,163,184,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(148,163,184,.035) 1px,transparent 1px);background-size:38px 38px}
        .cuboid-app{background:#f5f7fb!important;color:#1e293b!important}
        .cuboid-app .MuiBox-root{background:transparent!important;color:inherit}
        .cuboid-app .MuiCard-root{background:#fff!important;color:#1e293b!important;border-color:#e2e8f0!important}
        .cuboid-app .MuiCardContent-root{color:#1e293b}
        .cuboid-app .MuiTypography-root{color:#1e293b!important}
        .cuboid-app .MuiTableCell-root{color:#1e293b;border-color:#e2e8f0}
        .cuboid-app .MuiDialog-paper{
          background:#fff!important;
          color:#1e293b!important;
          opacity:1 !important;
        }

        /* Modal content stays fully opaque; only the backdrop separates
           the modal from the dashboard. */
        .cuboid-app .MuiDialog-paper,
        .cuboid-app .MuiDialog-paper * {
          opacity:1;
        }

        .MuiBackdrop-root {
          background-color: rgba(0,0,0,.18) !important;
        }


        /* =========================================================
           CUBOID FITNESS — INDUSTRY GYM VISUAL LAYER
           Visual only. No layout/API/functionality changes.
        ========================================================= */
        .cuboid-app {
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }

        .cuboid-app .MuiTypography-root,
        .cuboid-app .MuiButton-root,
        .cuboid-app .MuiInputBase-root,
        .cuboid-app .MuiInputLabel-root,
        .cuboid-app .MuiTableCell-root,
        .cuboid-app .MuiChip-label,
        .cuboid-app .MuiListItemText-root {
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }

        .cuboid-app .MuiSvgIcon-root {
          color: #475569;
        }

        .cuboid-app .MuiInputAdornment-root,
        .cuboid-app .MuiInputAdornment-root .MuiSvgIcon-root {
          color: #475569 !important;
        }

        .cuboid-app .MuiIconButton-root {
          color: #475569;
        }

        .cuboid-app .MuiOutlinedInput-root .MuiSvgIcon-root,
        .cuboid-app .MuiSelect-icon {
          color: #475569 !important;
        }

        .cuboid-app .MuiFormControlLabel-label {
          color: #1e293b !important;
        }

        /* 3D ambient gym environment */
        .cuboid-3d-gym-layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
          overflow: hidden;
          z-index: 0;
          perspective: 1200px;
        }

        .cuboid-3d-ring {
          position: absolute;
          border: 1px solid rgba(124, 58, 237, .16);
          border-radius: 50%;
          transform-style: preserve-3d;
          box-shadow:
            0 0 26px rgba(124, 58, 237, .08),
            inset 0 0 26px rgba(34, 211, 238, .03);
          animation: cuboid3dRing 12s ease-in-out infinite;
        }

        .cuboid-3d-ring.r1 {
          width: 360px;
          height: 160px;
          top: 12%;
          right: -90px;
          transform: rotateX(70deg) rotateZ(16deg);
        }

        .cuboid-3d-ring.r2 {
          width: 260px;
          height: 110px;
          left: -60px;
          bottom: 12%;
          transform: rotateX(68deg) rotateZ(-18deg);
          animation-delay: -4s;
        }

        .cuboid-3d-cube {
          position: absolute;
          width: 104px;
          height: 104px;
          border: 1px solid rgba(167, 139, 250, .22);
          background: linear-gradient(145deg, rgba(124, 58, 237, .06), rgba(34, 211, 238, .03));
          box-shadow:
            0 0 38px rgba(124, 58, 237, .10),
            inset 0 0 24px rgba(34, 211, 238, .04);
          transform-style: preserve-3d;
          animation: cuboid3dCube 11s ease-in-out infinite;
        }

        .cuboid-3d-cube:before,
        .cuboid-3d-cube:after {
          content: "";
          position: absolute;
          inset: 13px;
          border: 1px solid rgba(34, 211, 238, .14);
        }

        .cuboid-3d-cube:after {
          inset: 29px;
          border-color: rgba(167, 139, 250, .14);
        }

        .cuboid-3d-cube.c1 {
          top: 25%;
          left: 7%;
        }

        .cuboid-3d-cube.c2 {
          width: 76px;
          height: 76px;
          right: 7%;
          bottom: 24%;
          animation-delay: -5s;
        }

        .cuboid-3d-dumbbell {
          position: absolute;
          width: 170px;
          height: 50px;
          transform-style: preserve-3d;
          filter: drop-shadow(0 0 20px rgba(124, 58, 237, .16));
          animation: cuboid3dDumbbell 8s ease-in-out infinite;
        }

        .cuboid-3d-dumbbell .shaft {
          position: absolute;
          left: 34px;
          right: 34px;
          top: 22px;
          height: 7px;
          border-radius: 999px;
          background: linear-gradient(90deg, #7c3aed, #22d3ee, #7c3aed);
          box-shadow: 0 0 18px rgba(34, 211, 238, .18);
        }

        .cuboid-3d-dumbbell .plate {
          position: absolute;
          top: 10px;
          width: 22px;
          height: 30px;
          border-radius: 5px;
          background: linear-gradient(180deg, #a78bfa, #22d3ee);
          border: 1px solid rgba(255,255,255,.18);
          box-shadow: 0 0 15px rgba(124,58,237,.22);
        }

        .cuboid-3d-dumbbell .p1 { left: 13px; }
        .cuboid-3d-dumbbell .p2 { left: 0; top: 5px; height: 40px; }
        .cuboid-3d-dumbbell .p3 { right: 13px; }
        .cuboid-3d-dumbbell .p4 { right: 0; top: 5px; height: 40px; }

        .cuboid-3d-dumbbell.d1 {
          top: 30%;
          right: 11%;
        }

        .cuboid-3d-dumbbell.d2 {
          bottom: 18%;
          left: 9%;
          transform: scale(.72) rotateY(180deg);
          animation-delay: -3s;
        }

        .cuboid-scanline {
          position: absolute;
          top: 8%;
          left: -25%;
          width: 18%;
          height: 84%;
          background: linear-gradient(
            90deg,
            transparent,
            rgba(255,255,255,.025),
            rgba(34,211,238,.05),
            transparent
          );
          transform: skewX(-18deg);
          animation: cuboid3dScan 9s linear infinite;
        }

        @keyframes cuboidBrandAdmin {
          0%,100% { transform: translateY(0); filter: drop-shadow(0 0 0 rgba(139,92,246,0)); }
          50% { transform: translateY(-1px); filter: drop-shadow(0 0 10px rgba(139,92,246,.38)); }
        }

        @keyframes cuboid3dRing {
          0%,100% { transform: rotateX(70deg) rotateZ(16deg) translate3d(0,0,0); opacity:.45; }
          50% { transform: rotateX(63deg) rotateZ(28deg) translate3d(0,-18px,0); opacity:.8; }
        }

        @keyframes cuboid3dCube {
          0%,100% {
            transform: perspective(700px) rotateX(10deg) rotateY(-16deg) translate3d(0,0,0);
          }
          50% {
            transform: perspective(700px) rotateX(-8deg) rotateY(18deg) translate3d(0,-22px,16px);
          }
        }

        @keyframes cuboid3dDumbbell {
          0%,100% {
            transform: perspective(700px) rotateX(9deg) rotateY(-18deg) rotateZ(-4deg) translate3d(0,0,0);
          }
          50% {
            transform: perspective(700px) rotateX(-8deg) rotateY(18deg) rotateZ(4deg) translate3d(10px,-16px,24px);
          }
        }

        @keyframes cuboid3dScan {
          0% { transform: translateX(-120%) skewX(-18deg); }
          100% { transform: translateX(760%) skewX(-18deg); }
        }

        /* Dark glass surfaces with crisp white content. */
        .cuboid-app .cuboid-card {
          color: #ffffff;
          background: linear-gradient(145deg, rgba(11,18,32,.94), rgba(8,14,24,.88)) !important;
          border-color: rgba(148,163,184,.15) !important;
          backdrop-filter: blur(16px);
        }

        .cuboid-app .cuboid-card .MuiTypography-root {
          color: #ffffff;
        }

        .cuboid-app .cuboid-card .MuiTypography-root[style*="color"],
        .cuboid-app .cuboid-card .MuiTypography-colorTextSecondary {
          color: rgba(255,255,255,.68) !important;
        }

        /* Add Member dialog: every symbol and text is white. */
        .cuboid-app .MuiDialog-paper {
          color: #ffffff;
        }

        .cuboid-app .MuiDialog-paper .MuiTypography-root,
        .cuboid-app .MuiDialog-paper .MuiInputLabel-root,
        .cuboid-app .MuiDialog-paper .MuiInputBase-input,
        .cuboid-app .MuiDialog-paper .MuiSelect-select,
        .cuboid-app .MuiDialog-paper .MuiFormControlLabel-label,
        .cuboid-app .MuiDialog-paper .MuiButton-root,
        .cuboid-app .MuiDialog-paper .MuiSvgIcon-root,
        .cuboid-app .MuiDialog-paper .MuiInputAdornment-root {
          color: #ffffff !important;
        }

        /* ADD MEMBER — consistent dark fields */
        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiInputBase-root {
          background: #0a101c !important;
          color: #ffffff !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiInputBase-input {
          color: #ffffff !important;
          -webkit-text-fill-color: #ffffff !important;
          caret-color: #ffffff !important;
          background: transparent !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiInputLabel-root {
          color: rgba(255,255,255,.72) !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiInputLabel-root.Mui-focused {
          color: #a78bfa !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiOutlinedInput-notchedOutline {
          border-color: #334155 !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline {
          border-color: #64748b !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline {
          border-color: #8b5cf6 !important;
          border-width: 2px !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiSelect-select {
          color: #ffffff !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiSelect-icon {
          color: #ffffff !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiInputBase-input::placeholder {
          color: rgba(255,255,255,.55) !important;
          opacity: 1 !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiOutlinedInput-root.Mui-disabled {
          background: #111827 !important;
          opacity: 1 !important;
        }

        .cuboid-app .MuiDialog-paper .MuiTextField-root .MuiOutlinedInput-root.Mui-disabled .MuiInputBase-input {
          color: #cbd5e1 !important;
          -webkit-text-fill-color: #cbd5e1 !important;
          opacity: 1 !important;
        }

        .cuboid-app .MuiDialog-paper .MuiInputBase-input::placeholder {
          color: rgba(255,255,255,.62) !important;
          opacity: 1;
        }

        .cuboid-app .MuiDialog-paper .MuiOutlinedInput-notchedOutline {
          border-color: rgba(148,163,184,.26) !important;
        }

        .cuboid-app .MuiDialog-paper .MuiButton-outlined {
          color: #ffffff !important;
          border-color: rgba(255,255,255,.30) !important;
        }

        .cuboid-app .MuiDialog-paper .MuiInputAdornment-root {
          color: #ffffff !important;
        }


        /* =========================================================
           CUBOID FITNESS — CONSISTENT SECTION TYPOGRAPHY
           Same white font/icon language across WhatsApp and every section.
        ========================================================= */
        .cuboid-app {
          color: #ffffff;
        }

        .cuboid-app main,
        .cuboid-app main .MuiTypography-root,
        .cuboid-app main .MuiButton-root,
        .cuboid-app main .MuiListItemText-root,
        .cuboid-app main .MuiTableCell-root,
        .cuboid-app main .MuiInputBase-root,
        .cuboid-app main .MuiInputBase-input,
        .cuboid-app main .MuiSelect-select,
        .cuboid-app main .MuiInputLabel-root,
        .cuboid-app main .MuiFormHelperText-root {
          color: #ffffff;
        }

        .cuboid-app main .MuiSvgIcon-root,
        .cuboid-app main .MuiInputAdornment-root,
        .cuboid-app main .MuiInputAdornment-root .MuiSvgIcon-root,
        .cuboid-app main .MuiIconButton-root {
          color: #ffffff !important;
        }

        .cuboid-app main .MuiInputBase-input::placeholder {
          color: rgba(255,255,255,.62) !important;
          opacity: 1;
        }

        .cuboid-app main .MuiInputLabel-root.Mui-focused {
          color: #ffffff !important;
        }

        .cuboid-app main .MuiOutlinedInput-notchedOutline {
          border-color: rgba(148,163,184,.24);
        }

        /* Secondary copy is the same soft-white used on the WhatsApp section. */
        .cuboid-app main .cuboid-secondary,
        .cuboid-app main .MuiTypography-root.cuboid-secondary {
          color: rgba(255,255,255,.68) !important;
        }

        /* Neutral text helpers that were using the old slate palette. */
        .cuboid-app main .text-secondary,
        .cuboid-app main .section-secondary {
          color: rgba(255,255,255,.68) !important;
        }

        /* Keep semantic status/accent colors where the UI deliberately needs them. */
        .cuboid-app main .status-success { color:#4ade80 !important; }
        .cuboid-app main .status-warning { color:#fb923c !important; }
        .cuboid-app main .status-danger { color:#fb7185 !important; }
        .cuboid-app main .status-accent { color:#a78bfa !important; }
        .cuboid-app main .status-cyan { color:#67e8f9 !important; }


        /* =========================================================
           WHATSAPP — INDUSTRY LEVEL DARK GLASS SYSTEM
        ========================================================= */
        .cuboid-whatsapp {
          position: relative;
          isolation: isolate;
          padding: 4px;
          border-radius: 24px;
          background:
            radial-gradient(circle at 88% 8%, rgba(37,211,102,.12), transparent 28%),
            radial-gradient(circle at 8% 92%, rgba(124,58,237,.12), transparent 30%),
            linear-gradient(145deg, rgba(7,15,22,.96), rgba(5,10,16,.92));
          border: 1px solid rgba(37,211,102,.16);
          box-shadow:
            0 28px 80px rgba(0,0,0,.30),
            inset 0 1px 0 rgba(255,255,255,.03);
          overflow: hidden;
        }

        .cuboid-whatsapp:before {
          content: "";
          position: absolute;
          inset: 0;
          background-image:
            linear-gradient(rgba(255,255,255,.022) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,.022) 1px, transparent 1px);
          background-size: 34px 34px;
          opacity: .42;
          mask-image: linear-gradient(to bottom, black, transparent 78%);
          pointer-events: none;
        }

        .cuboid-whatsapp:after {
          content: "";
          position: absolute;
          top: -40%;
          left: -20%;
          width: 22%;
          height: 180%;
          transform: rotate(18deg);
          background: linear-gradient(90deg, transparent, rgba(37,211,102,.065), transparent);
          animation: cuboidWhatsappScan 8s linear infinite;
          pointer-events: none;
        }

        .cuboid-whatsapp > * {
          position: relative;
          z-index: 1;
        }

        .cuboid-whatsapp-header {
          display:flex;
          align-items:center;
          gap:12px;
          margin-bottom:18px;
        }

        .cuboid-whatsapp-icon {
          width:44px;
          height:44px;
          border-radius:14px;
          display:grid;
          place-items:center;
          color:#25d366 !important;
          background:linear-gradient(145deg, rgba(37,211,102,.18), rgba(37,211,102,.05));
          border:1px solid rgba(37,211,102,.24);
          box-shadow:0 0 24px rgba(37,211,102,.12);
          animation:cuboidWhatsappPulse 3.5s ease-in-out infinite;
        }

        .cuboid-whatsapp-title {
          font-weight:950 !important;
          letter-spacing:-.4px !important;
          color:#ffffff !important;
        }

        .cuboid-whatsapp-subtitle {
          color:rgba(255,255,255,.66) !important;
          font-size:12px !important;
        }

        .cuboid-whatsapp-card {
          position:relative;
          overflow:hidden;
          background:linear-gradient(145deg, rgba(12,21,29,.94), rgba(7,14,21,.92)) !important;
          border:1px solid rgba(148,163,184,.14) !important;
          border-radius:18px !important;
          color:#ffffff !important;
          box-shadow:0 18px 46px rgba(0,0,0,.24) !important;
          backdrop-filter:blur(18px);
        }

        .cuboid-whatsapp-card:after {
          content:"";
          position:absolute;
          inset:0;
          pointer-events:none;
          background:linear-gradient(130deg, transparent 0 46%, rgba(255,255,255,.025) 50%, transparent 54%);
          background-size:220% 100%;
          animation:cuboidWhatsappSheen 8s ease-in-out infinite;
        }

        .cuboid-whatsapp .MuiCardContent-root {
          position:relative;
          z-index:1;
        }

        .cuboid-whatsapp .MuiTypography-root,
        .cuboid-whatsapp .MuiTableCell-root,
        .cuboid-whatsapp .MuiButton-root,
        .cuboid-whatsapp .MuiInputBase-input,
        .cuboid-whatsapp .MuiSelect-select,
        .cuboid-whatsapp .MuiInputLabel-root,
        .cuboid-whatsapp .MuiFormHelperText-root,
        .cuboid-whatsapp .MuiChip-label {
          color:#ffffff !important;
        }

        .cuboid-whatsapp .MuiInputLabel-root {
          color:rgba(255,255,255,.76) !important;
        }

        .cuboid-whatsapp .MuiInputLabel-root.Mui-focused {
          color:#ffffff !important;
        }

        .cuboid-whatsapp .MuiInputBase-input::placeholder {
          color:rgba(255,255,255,.48) !important;
          opacity:1;
        }

        .cuboid-whatsapp .MuiOutlinedInput-notchedOutline {
          border-color:rgba(148,163,184,.24) !important;
        }

        .cuboid-whatsapp .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline {
          border-color:rgba(37,211,102,.30) !important;
        }

        .cuboid-whatsapp .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline {
          border-color:rgba(37,211,102,.54) !important;
          box-shadow:0 0 0 3px rgba(37,211,102,.06);
        }

        .cuboid-whatsapp .MuiSvgIcon-root {
          color:#ffffff !important;
        }

        .cuboid-whatsapp .MuiCheckbox-root {
          color:rgba(255,255,255,.48) !important;
        }

        .cuboid-whatsapp .MuiCheckbox-root.Mui-checked {
          color:#25d366 !important;
        }

        .cuboid-whatsapp .MuiButton-outlined {
          color:#ffffff !important;
          border-color:rgba(255,255,255,.22) !important;
          background:rgba(255,255,255,.02) !important;
        }

        .cuboid-whatsapp .MuiButton-outlined:hover {
          border-color:rgba(37,211,102,.42) !important;
          background:rgba(37,211,102,.06) !important;
        }

        .cuboid-whatsapp .whatsapp-member-head {
          background:rgba(255,255,255,.035);
          border-bottom:1px solid rgba(148,163,184,.12);
          color:#ffffff;
        }

        .cuboid-whatsapp .whatsapp-member-row {
          background:rgba(7,15,22,.74);
          border-bottom:1px solid rgba(148,163,184,.08);
          transition:background .18s ease, transform .18s ease;
        }

        .cuboid-whatsapp .whatsapp-member-row:hover {
          background:rgba(37,211,102,.045);
        }

        .cuboid-whatsapp .whatsapp-member-row.is-selected {
          background:linear-gradient(90deg, rgba(37,211,102,.09), rgba(37,211,102,.025)) !important;
          box-shadow:inset 3px 0 0 #25d366;
        }

        .cuboid-whatsapp .whatsapp-table-shell {
          border:1px solid rgba(148,163,184,.14);
          border-radius:14px;
          overflow:hidden;
          background:rgba(3,8,13,.72);
          box-shadow:inset 0 1px 0 rgba(255,255,255,.025);
        }

        .cuboid-whatsapp .whatsapp-variable {
          background:rgba(37,211,102,.08) !important;
          color:#ffffff !important;
          border:1px solid rgba(37,211,102,.18) !important;
        }

        .cuboid-whatsapp .whatsapp-send {
          background:linear-gradient(135deg,#16a34a,#25d366) !important;
          color:#ffffff !important;
          box-shadow:0 12px 30px rgba(37,211,102,.18) !important;
          border-radius:12px !important;
        }

        .cuboid-whatsapp .whatsapp-send:hover {
          background:linear-gradient(135deg,#15803d,#20bd5d) !important;
          box-shadow:0 16px 34px rgba(37,211,102,.24) !important;
        }

        .cuboid-whatsapp .whatsapp-single {
          color:#ffffff !important;
          border-color:rgba(37,211,102,.32) !important;
          background:rgba(37,211,102,.055) !important;
        }

        .cuboid-whatsapp .whatsapp-single:hover {
          border-color:rgba(37,211,102,.58) !important;
          background:rgba(37,211,102,.11) !important;
        }

        @keyframes cuboidWhatsappPulse {
          0%,100% { transform:translateY(0); box-shadow:0 0 0 rgba(37,211,102,0); }
          50% { transform:translateY(-2px); box-shadow:0 0 28px rgba(37,211,102,.16); }
        }

        @keyframes cuboidWhatsappScan {
          from { transform:translateX(-120%) rotate(18deg); }
          to { transform:translateX(650%) rotate(18deg); }
        }

        @keyframes cuboidWhatsappSheen {
          0%,55%,100% { background-position:200% 0; }
          75% { background-position:-40% 0; }
        }

        @media (max-width:900px) {
          .cuboid-whatsapp {
            border-radius:18px;
            padding:2px;
          }
        }

        /* Consistent light surfaces and readable neutral text across every section. */
        .cuboid-app,
        .cuboid-app main {
          background:#f5f7fb !important;
          color:#1e293b !important;
        }
        .cuboid-app .cuboid-card,
        .cuboid-app .cuboid-whatsapp-card {
          background:#ffffff !important;
          color:#1e293b !important;
          border:1px solid #e2e8f0 !important;
          box-shadow:0 2px 12px rgba(15,23,42,.06) !important;
          backdrop-filter:none !important;
        }
        .cuboid-app .cuboid-card .MuiTypography-root,
        .cuboid-app main .MuiTypography-root,
        .cuboid-app .cuboid-whatsapp .MuiTypography-root {
          color:#1e293b !important;
        }
        .cuboid-app .cuboid-card .MuiTypography-root[style*="color"],
        .cuboid-app main .cuboid-secondary,
        .cuboid-app main .text-secondary,
        .cuboid-app main .section-secondary,
        .cuboid-app .cuboid-whatsapp-subtitle {
          color:#64748b !important;
        }
        .cuboid-app .MuiTableCell-root {
          color:#1e293b !important;
          border-color:#e2e8f0 !important;
        }
        .cuboid-app .MuiInputBase-root {
          color:#1e293b !important;
          background:#ffffff !important;
        }
        .cuboid-app .MuiInputBase-input,
        .cuboid-app .MuiSelect-select {
          color:#1e293b !important;
          -webkit-text-fill-color:#1e293b !important;
        }
        .cuboid-app .MuiInputLabel-root,
        .cuboid-app .MuiFormControlLabel-label,
        .cuboid-app .MuiFormHelperText-root {
          color:#475569 !important;
        }
        .cuboid-app .MuiOutlinedInput-notchedOutline {
          border-color:#cbd5e1 !important;
        }
        .cuboid-app .MuiSvgIcon-root,
        .cuboid-app .MuiIconButton-root,
        .cuboid-app .MuiSelect-icon {
          color:#475569 !important;
        }
        .cuboid-app .MuiChip-root {
          color:#334155 !important;
          background:#eef2f7 !important;
        }
        .cuboid-app .MuiButton-outlined,
        .cuboid-app .MuiButton-text {
          color:#1d4ed8 !important;
          border-color:#cbd5e1 !important;
        }
        .cuboid-app .MuiButton-contained .MuiSvgIcon-root {
          color:#ffffff !important;
        }
        .cuboid-app .cuboid-whatsapp {
          background:#f8fafc !important;
          border:1px solid #e2e8f0 !important;
          box-shadow:none !important;
        }
        .cuboid-app .MuiDrawer-paper,
        .cuboid-app .MuiDialog-paper {
          background:#ffffff !important;
          color:#1e293b !important;
        }
        .cuboid-app .cuboid-whatsapp .MuiButton-contained,
        .cuboid-app .cuboid-whatsapp .whatsapp-send {
          color:#ffffff !important;
        }

      `}</style>

      {/* Ambient cuboid scene */}
      <Box sx={{ position:"fixed", inset:0, pointerEvents:"none", opacity:.8 }}>
        <Box className="cuboid-grid" sx={{ position:"absolute", inset:0, opacity:.35 }} />
        <Box sx={{ position:"absolute", top:90, right:7, width:320, height:320, borderRadius:"50%", background:"radial-gradient(circle, rgba(124,58,237,.20), transparent 65%)", filter:"blur(8px)" }} />
        <Box sx={{ position:"absolute", bottom:-120, left:100, width:420, height:420, borderRadius:"50%", background:"radial-gradient(circle, rgba(14,165,233,.12), transparent 65%)", filter:"blur(10px)" }} />
        <Box sx={{ position:"absolute", top:100, right:80, width:82, height:82, border:"1px solid rgba(139,92,246,.55)", transform:"rotate(45deg)", animation:"cuboidFloat 5s ease-in-out infinite", boxShadow:"0 0 30px rgba(139,92,246,.16)" }} />
        <Box sx={{ position:"absolute", top:138, right:118, width:82, height:82, border:"1px solid rgba(56,189,248,.28)", transform:"rotate(45deg)", animation:"cuboidFloat 6s ease-in-out infinite reverse" }} />
      </Box>

      {/* Top bar */}
      <AppBar
        position="fixed"
        sx={{
          width:{xs:"100%",md:`calc(100% - ${drawerWidth}px)`},
          ml:{xs:0,md:`${drawerWidth}px`},
          bgcolor:"rgba(5,8,18,.82)", color:"#fff",
          backdropFilter:"blur(18px)", borderBottom:"1px solid #182235", boxShadow:"none", zIndex:1201,
        }}
      >
        <Toolbar sx={{ minHeight:"72px!important", justifyContent:"space-between", gap:2 }}>
          <Box sx={{ display:"flex", alignItems:"center", gap:1.5, flex:1 }}>
            <IconButton
              onClick={() => setMobileDrawerOpen(true)}
              sx={{ display:{xs:"grid",md:"none"}, color:"#c4b5fd", placeItems:"center" }}
              aria-label="Open navigation"
            >
              <Menu />
            </IconButton>
            <Box sx={{ width:38,height:38,borderRadius:2,border:"1px solid #6d4aff",display:"grid",placeItems:"center",background:"linear-gradient(145deg,#17122d,#0b1220)",boxShadow:"0 0 22px rgba(124,58,237,.22)" }}>
              <FitnessCenter sx={{ fontSize:19,color:"#a78bfa" }} />
            </Box>
            <Box sx={{ display:{xs:"none",md:"block"}, maxWidth:440, flex:1 }}>
              <TextField fullWidth size="small" placeholder="Search members, plans, payments..." InputProps={{ startAdornment:<InputAdornment position="start"><Search sx={{color:"#64748b"}}/></InputAdornment> }} sx={{"& .MuiOutlinedInput-root":{bgcolor:"#0b1220",borderRadius:2.5,color:"#e5e7eb","& fieldset":{borderColor:"#1f2a3a"},"&:hover fieldset":{borderColor:"#4c3a8a"}}}} />
            </Box>
            <Box sx={{display:{xs:"block",md:"none"},maxWidth:160,overflow:"hidden"}}><Typography fontWeight={900} noWrap>{gym?.name || "GYM WORKSPACE"}</Typography></Box>
          </Box>
          <Box sx={{display:"flex",alignItems:"center",gap:1}}>
            <IconButton sx={{color:"#94a3b8"}}><NotificationsNone/></IconButton>
            <Box sx={{display:{xs:"none",sm:"block"},textAlign:"right",mr:1}}>
              <Typography sx={{fontSize:12,fontWeight:800}}>{gym?.name || "Gym workspace"}</Typography>
              <Typography sx={{fontSize:10,color:"#64748b"}}>{new Date(`${today}T00:00:00`).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"}).toUpperCase()}</Typography>
            </Box>
            <Avatar sx={{width:38,height:38,bgcolor:"#17122d",color:"#c4b5fd",border:"1px solid #6d4aff"}}>A</Avatar>
          </Box>
        </Toolbar>
      </AppBar>

      {/* Sidebar */}
      <Drawer variant="permanent" sx={{display:{xs:"none",md:"block"},width:drawerWidth,flexShrink:0,"& .MuiDrawer-paper":{width:drawerWidth,boxSizing:"border-box",bgcolor:"#070b14",color:"#fff",borderRight:"1px solid #182235",overflow:"hidden"}}}>
        <Toolbar sx={{minHeight:"72px!important",px:2.2}}>
          <Box sx={{display:"flex",alignItems:"center",gap:1.2}}>
            <Box sx={{width:40,height:40,borderRadius:2,border:"1px solid #8b5cf6",display:"grid",placeItems:"center",background:"linear-gradient(145deg,#1b1235,#0b1220)",boxShadow:"0 0 24px rgba(139,92,246,.25)",animation:"cuboidGlow 3s ease-in-out infinite"}}><Box sx={{width:17,height:17,border:"2px solid #a78bfa",transform:"rotate(45deg)"}}/></Box>
            <Box><Typography
                sx={{
                  fontWeight: 1000,
                  fontSize: 13,
                  letterSpacing: 1.1,
                  lineHeight: 1,
                  color: "#ffffff",
                  textShadow: "0 0 18px rgba(139,92,246,.35)",
                  animation: "cuboidBrandAdmin 3.5s ease-in-out infinite",
                }}
              >
                UNIVERSAL GYM
              </Typography>
              <Typography
                sx={{
                  mt: .4,
                  fontSize: 7.5,
                  letterSpacing: 1.2,
                  color: "#a78bfa",
                  fontWeight: 950,
                  textShadow: "0 0 14px rgba(34,211,238,.26)",
                }}
              >
                MANAGEMENT BY BONDTECH
              </Typography></Box>
          </Box>
        </Toolbar>
        <List sx={{px:1.2,pt:1}}>
          <SidebarItem icon={<DashboardIcon/>} text="Dashboard" active={page==="Dashboard"} onClick={()=>setPage("Dashboard")} />
          <SidebarItem icon={<People/>} text="Members" active={page==="Members"} onClick={()=>setPage("Members")} />
          <SidebarItem icon={<PendingActions/>} text={`Approvals${registrationRequests.filter(r=>r.status==="Pending").length?` (${registrationRequests.filter(r=>r.status==="Pending").length})`:""}`} active={page==="Approvals"} onClick={()=>{setPage("Approvals");loadRegistrationRequests();}} />
          <SidebarItem icon={<Cancel/>} text="Expired Members" active={page==="Expired Members"} onClick={()=>setPage("Expired Members")} />
          <SidebarItem icon={<Warning/>} text="Expiring Soon" active={page==="Expiring Soon"} onClick={()=>setPage("Expiring Soon")} />
          <SidebarItem icon={<WhatsApp/>} text="WhatsApp" active={page==="WhatsApp"} onClick={()=>setPage("WhatsApp")} />
          <SidebarItem icon={<Payments/>} text="Payments" active={page==="Payments"} onClick={()=>setPage("Payments")} />
          <SidebarItem icon={<AccountBalanceWallet/>} text="Subscription" active={page==="Billing"} onClick={()=>setPage("Billing")} />
          <SidebarItem icon={<AccountBalanceWallet/>} text="Financial Analysis" active={page==="Financial Analysis"} onClick={()=>setPage("Financial Analysis")} />
          <SidebarItem icon={<Settings/>} text="Settings" active={page==="Settings"} onClick={()=>setPage("Settings")} />
        </List>
        <Box sx={{mt:"auto",p:1.5}}>
          <Box sx={{p:1.5,borderRadius:3,border:"1px solid #1f2a3a",bgcolor:"#0b1220"}}>
            <Typography sx={{fontSize:9,color:"#64748b",letterSpacing:1.4,fontWeight:900}}>SYSTEM STATUS</Typography>
            <Box sx={{display:"flex",alignItems:"center",gap:1,mt:1}}><Box sx={{width:7,height:7,borderRadius:"50%",bgcolor:"#22c55e",boxShadow:"0 0 10px #22c55e"}}/><Typography sx={{fontSize:12,fontWeight:800}}>All systems operational</Typography></Box>
          </Box>
          <Button fullWidth startIcon={<Logout/>} onClick={handleLogout} sx={{mt:1.2,color:"#64748b",justifyContent:"flex-start",textTransform:"none"}}>Logout</Button>
        </Box>
      </Drawer>

      <Drawer
        anchor="left"
        open={mobileDrawerOpen}
        onClose={() => setMobileDrawerOpen(false)}
        sx={{ display:{xs:"block",md:"none"} }}
        PaperProps={{ sx:{ width:280, bgcolor:"#070b14", color:"#fff", borderRight:"1px solid #182235" } }}
      >
        <Toolbar sx={{ minHeight:"72px!important", px:2 }}>
          <Typography sx={{ fontSize:14, fontWeight:1000, letterSpacing:.8 }}>UNIVERSAL GYM</Typography>
        </Toolbar>
        <List sx={{ px:1.2, pt:1 }}>
          {[
            ["Dashboard", <DashboardIcon/>],
            ["Members", <People/>],
            ["Approvals", <PendingActions/>],
            ["Expired Members", <Cancel/>],
            ["Expiring Soon", <Warning/>],
            ["WhatsApp", <WhatsApp/>],
            ["Payments", <Payments/>],
            ["Billing", <AccountBalanceWallet/>],
            ["Financial Analysis", <AccountBalanceWallet/>],
            ["Settings", <Settings/>],
          ].map(([text, icon]) => (
            <SidebarItem
              key={text}
              icon={icon}
              text={text}
              active={page===text}
              onClick={()=>{
                setPage(text);
                setMobileDrawerOpen(false);
                if (text==="Approvals") loadRegistrationRequests();
              }}
            />
          ))}
        </List>
        <Box sx={{ mt:"auto", p:1.5 }}>
          <Button fullWidth startIcon={<Logout/>} onClick={handleLogout} sx={{ color:"#94a3b8", justifyContent:"flex-start", textTransform:"none" }}>Logout</Button>
        </Box>
      </Drawer>

      <Box
        sx={{
          display:{xs:"grid",md:"none"},
          gridTemplateColumns:"repeat(6,1fr)",
          position:"fixed",
          left:8,
          right:8,
          bottom:8,
          zIndex:1300,
          height:64,
          bgcolor:"rgba(255,255,255,.96)",
          border:"1px solid #e2e8f0",
          borderRadius:3,
          boxShadow:"0 10px 30px rgba(15,23,42,.18)",
          backdropFilter:"blur(16px)",
        }}
      >
        {[
          ["Dashboard", <DashboardIcon sx={{fontSize:20}}/>],
          ["Members", <People sx={{fontSize:20}}/>],
          ["Approvals", <PendingActions sx={{fontSize:20}}/>],
          ["Payments", <Payments sx={{fontSize:20}}/>],
          ["Billing", <AccountBalanceWallet sx={{fontSize:20}}/>],
          ["Settings", <Settings sx={{fontSize:20}}/>],
        ].map(([text, icon]) => (
          <IconButton
            key={text}
            onClick={()=>{
              setPage(text);
              if (text==="Approvals") loadRegistrationRequests();
            }}
            sx={{
              height:64,
              borderRadius:2,
              display:"flex",
              flexDirection:"column",
              gap:.2,
              color:page===text?"#7c3aed":"#64748b",
            }}
          >
            {icon}
            <Typography sx={{fontSize:8,fontWeight:900,lineHeight:1}}>{text==="Financial Analysis"?"Finance":text==="Expired Members"?"Expired":text}</Typography>
          </IconButton>
        ))}
      </Box>

      <Box
        component="main"
        className="cuboid-main-content"
        sx={{
          flexGrow: 1,
          width: 0,
          minWidth: 0,
          overflowX: "hidden",
          p: { xs: 1.25, md: 3.5 },
          pb: { xs: "88px!important", md: 3.5 },
          mt: {xs:8,md:9},
          position: "relative",
          zIndex: 1,
          boxSizing: "border-box",
        }}
      >
        {page === "Dashboard" && (
          <Box>
            <Box sx={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",gap:2,mb:3,flexWrap:"wrap"}}>
              <Box>
                <Typography sx={{fontSize:{xs:26,md:34},fontWeight:950,letterSpacing:"-1px"}}>Command Center</Typography>
                <Typography sx={{color:"#64748b",mt:.5,fontSize:13}}>Live operations for {gym?.name || "your gym workspace"}.</Typography>
              </Box>
              <Chip icon={<EventAvailable sx={{fontSize:16}}/>} label={`Today · ${new Date(`${today}T00:00:00`).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"})}`} sx={{bgcolor:"#0b1220",color:"#a78bfa",border:"1px solid #2b2250",fontWeight:800}} />
            </Box>

            {/* KPI row */}
            <Grid container spacing={2} sx={{ width: "100%", boxSizing: "border-box", alignItems: "stretch" }}>
              {[
                ["TOTAL MEMBERS",members.length,People,"#a78bfa",totalGrowth.delta,totalGrowth.note],
                ["ACTIVE MEMBERS",activeMembers,CheckCircle,"#22d3ee",activeGrowth.delta,activeGrowth.note],
                ["NEW THIS MONTH",newThisMonth,GroupAdd,"#38bdf8",newJoinsGrowth.delta,newJoinsGrowth.note],
                ["EXPIRING SOON",expiringSoon,Warning,"#fb923c","3 days","attention"],
                ["MONTHLY REVENUE",`₹${monthlyRevenue.toLocaleString("en-IN")}`,MonetizationOn,"#34d399","Live","received"],
              ].map(([title,value,Icon,accent,delta,note],i)=>(
                <Grid item xs={12} sm={6} lg={2.4} key={title} sx={{ minWidth: 0, boxSizing: "border-box" }}>
                  <Box className="cuboid-card cuboid-hover" sx={{height:"100%",boxSizing:"border-box",p:2,borderRadius:3,bgcolor:"rgba(11,18,32,.88)",border:"1px solid #1c293d",boxShadow:"0 14px 40px rgba(0,0,0,.20)"}}>
                    <Box sx={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                      <Typography sx={{fontSize:9,color:"#64748b",letterSpacing:1.2,fontWeight:900}}>{title}</Typography>
                      <Box sx={{width:36,height:36,borderRadius:2,border:`1px solid ${accent}55`,display:"grid",placeItems:"center",color:accent,bgcolor:`${accent}10`}}><Icon sx={{fontSize:18}}/></Box>
                    </Box>
                    <Typography sx={{fontSize:28,fontWeight:950,mt:1.5,letterSpacing:"-.8px"}}>{value}</Typography>
                    <Box sx={{display:"flex",alignItems:"center",gap:.5,mt:.8}}>{String(delta).startsWith("-")?<TrendingDown sx={{fontSize:13,color:"#f87171"}}/>:<TrendingUp sx={{fontSize:13,color:accent}}/>}<Typography sx={{fontSize:10,color:String(delta).startsWith("-")?"#f87171":accent,fontWeight:800}}>{delta}</Typography><Typography sx={{fontSize:10,color:"#64748b"}}>{note}</Typography></Box>
                  </Box>
                </Grid>
              ))}
            </Grid>

            {/* Analytics */}
            <Grid container spacing={2} sx={{ mt: .2, width: "100%", boxSizing: "border-box", alignItems: "stretch" }}>
              <Grid item xs={12} lg={7} sx={{ minWidth: 0, boxSizing: "border-box" }}>
                <Box className="cuboid-card" sx={{p:2.2,borderRadius:3,bgcolor:"rgba(11,18,32,.88)",border:"1px solid #1c293d",height:"100%",boxSizing:"border-box"}}>
                  <Box sx={{display:"flex",justifyContent:"space-between",alignItems:"center",mb:2}}><Box><Typography sx={{fontWeight:900,fontSize:14}}>Member Growth</Typography><Typography sx={{fontSize:10,color:"#64748b",mt:.3}}>Active member trajectory</Typography></Box><Chip label="LIVE" size="small" sx={{height:22,bgcolor:"#14261d",color:"#4ade80",fontSize:9,fontWeight:900}}/></Box>
                  <Box sx={{height:220,position:"relative",display:"flex",alignItems:"flex-end",gap:1.2,px:1,overflow:"hidden"}}>
                    {(() => {
                      const monthKeys = [];
                      const nowDate = new Date(`${today}T00:00:00`);
                      for (let offset = 11; offset >= 0; offset--) {
                        const d = new Date(nowDate);
                        d.setMonth(d.getMonth() - offset);
                        monthKeys.push({
                          month: d.getMonth(),
                          year: d.getFullYear(),
                        });
                      }

                      const monthlyCounts = monthKeys.map(({ month, year }) =>
                        members.filter((member) => {
                          if (!member.joiningDate) return false;
                          const joined = new Date(`${member.joiningDate}T00:00:00`);
                          return (
                            joined.getMonth() === month &&
                            joined.getFullYear() === year
                          );
                        }).length
                      );

                      const maxCount = Math.max(1, ...monthlyCounts);

                      return monthlyCounts.map((count, i) => {
                        const height = Math.max(
                          count === 0 ? 4 : 10,
                          Math.round((count / maxCount) * 100)
                        );

                        return (
                          <Box
                            key={`${monthKeys[i].year}-${monthKeys[i].month}`}
                            sx={{
                              flex: 1,
                              height: `${height}%`,
                              maxWidth: 34,
                              borderRadius: "7px 7px 2px 2px",
                              background: `linear-gradient(180deg, ${i % 2 ? "#22d3ee" : "#8b5cf6"}, rgba(139,92,246,.08))`,
                              border: `1px solid ${i % 2 ? "#22d3ee" : "#8b5cf6"}55`,
                              animation: `cuboidRise ${.35 + i * .05}s ease both`,
                              boxShadow: "0 0 16px rgba(139,92,246,.08)",
                              position: "relative",
                            }}
                          >
                            <Typography
                              sx={{
                                position: "absolute",
                                top: -20,
                                left: "50%",
                                transform: "translateX(-50%)",
                                fontSize: 8,
                                color: "rgba(255,255,255,.68)",
                                opacity: count ? 1 : 0,
                              }}
                            >
                              {count}
                            </Typography>
                          </Box>
                        );
                      });
                    })()}
                    <Box sx={{position:"absolute",left:0,right:0,bottom:0,borderBottom:"1px solid #243043"}}/>
                  </Box>
                  <Box sx={{display:"flex",justifyContent:"space-between",color:"#475569",fontSize:9,mt:1}}>{["SEP","OCT","NOV","DEC","JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG"].map(x=><span key={x}>{x}</span>)}</Box>
                </Box>
              </Grid>

              <Grid item xs={12} md={6} lg={2.5} sx={{ minWidth: 0, boxSizing: "border-box" }}>
                <Box className="cuboid-card" sx={{p:2.2,borderRadius:3,bgcolor:"rgba(11,18,32,.88)",border:"1px solid #1c293d",height:"100%",boxSizing:"border-box"}}>
                  <Typography sx={{fontWeight:900,fontSize:14}}>Plan Mix</Typography><Typography sx={{fontSize:10,color:"#64748b",mt:.3}}>Current members</Typography>
                  <Box sx={{width:140,height:140,mx:"auto",my:2,borderRadius:"50%",background:"conic-gradient(#8b5cf6 0 42%, #22d3ee 42% 70%, #38bdf8 70% 88%, #f59e0b 88% 100%)",display:"grid",placeItems:"center",position:"relative",animation:"cuboidPulse 4s ease-in-out infinite"}}><Box sx={{width:96,height:96,borderRadius:"50%",bgcolor:"#0b1220",display:"grid",placeItems:"center",textAlign:"center"}}><Typography sx={{fontSize:22,fontWeight:950}}>{members.length}</Typography><Typography sx={{fontSize:9,color:"#64748b"}}>TOTAL</Typography></Box></Box>
                  <Stack spacing={1}>{planStats.map((x,i)=><Box key={x.plan} sx={{display:"flex",alignItems:"center",gap:1}}><Box sx={{width:7,height:7,borderRadius:"50%",bgcolor:["#8b5cf6","#22d3ee","#38bdf8","#f59e0b"][i]}}/><Typography sx={{fontSize:10,flex:1,color:"#94a3b8"}}>{x.plan}</Typography><Typography sx={{fontSize:10,fontWeight:900}}>{x.count}</Typography></Box>)}</Stack>
                </Box>
              </Grid>

              <Grid item xs={12} md={6} lg={2.5} sx={{ minWidth: 0, boxSizing: "border-box" }}>
                <Box className="cuboid-card" sx={{p:2.2,borderRadius:3,bgcolor:"rgba(11,18,32,.88)",border:"1px solid #1c293d",height:"100%",boxSizing:"border-box"}}>
                  <Typography sx={{fontWeight:900,fontSize:14}}>Operations Pulse</Typography><Typography sx={{fontSize:10,color:"#64748b",mt:.3}}>Today at a glance</Typography>
                  <Stack spacing={1.5} sx={{mt:2}}>
                    {[["New registrations",newThisMonth,GroupAdd,"#a78bfa"],["Active members",activeMembers,CheckCircle,"#22c55e"],["Expiring soon",expiringSoon,Warning,"#fb923c"],["Revenue received",`₹${monthlyRevenue.toLocaleString("en-IN")}`,MonetizationOn,"#34d399"]].map(([label,val,Icon,c],i)=><Box key={label} sx={{display:"flex",alignItems:"center",gap:1.1,p:1.1,borderRadius:2,bgcolor:"#0a101c",border:"1px solid #172236"}}><Box sx={{width:30,height:30,borderRadius:1.7,bgcolor:`${c}12`,color:c,display:"grid",placeItems:"center"}}><Icon sx={{fontSize:15}}/></Box><Box sx={{flex:1}}><Typography sx={{fontSize:9,color:"#64748b"}}>{label}</Typography><Typography sx={{fontSize:14,fontWeight:900}}>{val}</Typography></Box></Box>)}
                  </Stack>
                </Box>
              </Grid>
            </Grid>

            {/* Members */}
            <Box sx={{mt:2}}>
              <MembersCard members={filteredMembers} search={search} setSearch={setSearch} onAdd={openAddMemberDialog} onBotAdd={() => setOpenMemberBot(true)} onDelete={handleDeleteMember} onMemberClick={setSelectedMember} onExport={exportGymMembers} exporting={exportingExcel} exportError={excelError} />
            </Box>
          </Box>
        )}

        {page === "Members" && <MembersCard members={filteredMembers} search={search} setSearch={setSearch} onAdd={openAddMemberDialog} onBotAdd={() => setOpenMemberBot(true)} onDelete={handleDeleteMember} onMemberClick={setSelectedMember} onExport={exportGymMembers} exporting={exportingExcel} exportError={excelError} />}
        {page === "Approvals" && <RegistrationApprovals requests={registrationRequests} onApprove={approveRegistrationRequest} onReject={rejectRegistrationRequest} />}
        {page === "Expired Members" && <ExpiredMembersCard members={expiredMemberList} search={search} setSearch={setSearch} onDelete={handleDeleteMember} />}
        {page === "Expiring Soon" && <ExpiringSoonCard members={expiringSoonList} onDelete={handleDeleteMember} />}
        {page === "WhatsApp" && <WhatsAppPage members={whatsappMembers} selectedMembers={selectedWhatsAppMembers} message={whatsappMessage} filter={whatsappFilter} setFilter={setWhatsappFilter} setMessage={setWhatsappMessage} onToggle={toggleWhatsAppMember} onSelectAll={selectAllWhatsApp} onClearAll={clearWhatsAppSelection} onSend={sendToSelectedWhatsApp} onSendSingle={sendWhatsAppMessage} />}
        {page === "Payments" && <PaymentsPage members={members} />}
        {page === "Billing" && <GymSubscriptionPage gym={gym} onGymUpdated={onGymUpdated} />}
        {page === "Financial Analysis" && <FinancialAnalysis members={members} />}
        {page === "Settings" && <GymSettings gym={gym} onGymUpdated={onGymUpdated} />}
      </Box>

      {/* Member profile drawer */}
      <Drawer anchor="right" open={Boolean(selectedMember)} onClose={()=>setSelectedMember(null)} PaperProps={{sx:{width:{xs:"100%",sm:430},bgcolor:"#070b14",color:"#e5e7eb",borderLeft:"1px solid #27324a",boxShadow:"-20px 0 70px rgba(0,0,0,.55)"}}}>
        {selectedMember && <Box sx={{height:"100%",display:"flex",flexDirection:"column"}}>
          <Box sx={{p:2.2,borderBottom:"1px solid #1b2638",display:"flex",justifyContent:"space-between",alignItems:"center"}}><Box><Typography sx={{fontSize:10,color:"#8b5cf6",letterSpacing:1.5,fontWeight:900}}>MEMBER PROFILE</Typography><Typography sx={{fontSize:19,fontWeight:950,mt:.4}}>{selectedMember.name}</Typography></Box><IconButton onClick={()=>setSelectedMember(null)} sx={{color:"#94a3b8"}}><Close/></IconButton></Box>
          <Box sx={{p:2.5,overflowY:"auto",flex:1}}>
            <Box sx={{p:2,borderRadius:3,border:"1px solid #2b2250",background:"radial-gradient(circle at 50% 0%,rgba(139,92,246,.18),transparent 55%),#0b1220",textAlign:"center",position:"relative",overflow:"hidden"}}>
              <Box sx={{position:"absolute",width:130,height:130,border:"1px solid #8b5cf655",transform:"rotate(45deg)",left:"calc(50% - 65px)",top:8,animation:"cuboidFloat 5s ease-in-out infinite"}}/>
              <Avatar src={selectedMember.photo || undefined} sx={{width:130,height:130,mx:"auto",border:"3px solid #8b5cf6",boxShadow:"0 0 34px rgba(139,92,246,.35)",bgcolor:"#111827",position:"relative"}}>{!selectedMember.photo && <People sx={{fontSize:55,color:"#64748b"}}/>}</Avatar>
              <Typography sx={{fontSize:20,fontWeight:950,mt:2}}>{selectedMember.name}</Typography>
              <Chip label={selectedMember.status || "Active"} size="small" sx={{mt:1,bgcolor:selectedMember.status==="Expired"?"#2a1116":"#10261b",color:selectedMember.status==="Expired"?"#fb7185":"#4ade80",fontWeight:900}}/>
            </Box>

            <Grid container spacing={1.2} sx={{mt:1.5}}>
              {[["MEMBER ID",selectedMember.id,BarChart],["PLAN",selectedMember.plan,FitnessCenter],["JOINING",selectedMember.joiningDate,CalendarMonth],["EXPIRY",selectedMember.expiryDate,EventAvailable],["PHONE",selectedMember.phone,Phone],["EMAIL",selectedMember.email || "Not added",Email],["GENDER",selectedMember.gender || "Not set",People]].map(([label,value,Icon])=><Grid item xs={6} key={label}><Box sx={{p:1.5,borderRadius:2.5,bgcolor:"#0b1220",border:"1px solid #182235"}}><Typography sx={{fontSize:8,color:"#64748b",letterSpacing:1,fontWeight:900}}>{label}</Typography><Typography sx={{fontSize:12,fontWeight:850,mt:.5,wordBreak:"break-word"}}>{value || "—"}</Typography></Box></Grid>)}
            </Grid>

            <Box sx={{mt:1.5,p:1.7,borderRadius:2.5,bgcolor:"#0b1220",border:"1px solid #182235"}}>
              <Typography sx={{fontSize:9,color:"#64748b",letterSpacing:1.2,fontWeight:900}}>PAYMENT SNAPSHOT</Typography>
              <Box sx={{display:"flex",justifyContent:"space-between",mt:1.2}}><Typography sx={{fontSize:12,color:"#94a3b8"}}>Plan fee</Typography><Typography sx={{fontWeight:900}}>₹{Number(selectedMember.planFee||0).toLocaleString("en-IN")}</Typography></Box>
              <Box sx={{display:"flex",justifyContent:"space-between",mt:.8}}><Typography sx={{fontSize:12,color:"#94a3b8"}}>Received</Typography><Typography sx={{fontWeight:900,color:"#34d399"}}>₹{Number(selectedMember.feeReceived||0).toLocaleString("en-IN")}</Typography></Box>
              <Box sx={{display:"flex",justifyContent:"space-between",mt:.8}}><Typography sx={{fontSize:12,color:"#94a3b8"}}>Method</Typography><Typography sx={{fontWeight:900}}>{selectedMember.paymentMethod || "—"}</Typography></Box>
               <Box sx={{display:"flex",justifyContent:"space-between",mt:.8,gap:2}}><Typography sx={{fontSize:12,color:"#94a3b8"}}>Payment Status</Typography><Chip size="small" label={selectedMember.paymentStatus || "Pending"} color={selectedMember.paymentStatus === "Paid" ? "success" : "warning"} /></Box>
               <Box sx={{display:"flex",justifyContent:"space-between",mt:.8,gap:2}}><Typography sx={{fontSize:12,color:"#94a3b8"}}>Transaction ID</Typography><Typography sx={{fontWeight:900,fontSize:11,wordBreak:"break-all",textAlign:"right"}}>{selectedMember.transactionId || selectedMember.utr || selectedMember.paymentTransactionId || "NOT STORED"}</Typography></Box>
            </Box>

            <Button
              fullWidth
              variant="outlined"
              startIcon={<Edit />}
              onClick={() => openMemberEditor(selectedMember)}
              sx={{mt:1.5,py:1.1,borderRadius:2.2,color:"#c4b5fd",borderColor:"#4c3a8a",fontWeight:900,textTransform:"none","&:hover":{borderColor:"#8b5cf6",bgcolor:"#14102a"}}}
            >
              Edit Member Details
            </Button>

            <Button
              fullWidth
              variant="contained"
              onClick={() => {
                setRenewForm({
                  plan: "Monthly",
                  amount: "1700",
                  paymentMethod:
                    selectedMember.paymentMethod || "UPI",
                  paymentDate: today,
                });
                setOpenRenewMember(true);
              }}
              sx={{
                mt: 1.5,
                py: 1.1,
                borderRadius: 2.2,
                bgcolor: "#7c3aed",
                color: "#ffffff",
                fontWeight: 900,
                textTransform: "none",
                "&:hover": {
                  bgcolor: "#6d28d9",
                },
              }}
            >
              Renew Membership
            </Button>

            <Box sx={{mt:1.5,p:1.7,borderRadius:2.5,bgcolor:"#0b1220",border:"1px solid #182235"}}>
              <Typography sx={{fontSize:9,color:"#64748b",letterSpacing:1.2,fontWeight:900}}>MEMBERSHIP HEALTH</Typography>
              <Box sx={{mt:1.5,height:8,bgcolor:"#172236",borderRadius:99,overflow:"hidden"}}><Box sx={{height:"100%",width:selectedMember.status==="Expired"?"100%":"72%",background:"linear-gradient(90deg,#8b5cf6,#22d3ee)",borderRadius:99}}/></Box>
              <Typography sx={{fontSize:10,color:"#64748b",mt:.8}}>{selectedMember.status==="Expired"?"Membership expired":"Membership currently active"}</Typography>
            </Box>
          </Box>
        </Box>}
      </Drawer>

      {/* ===================================================
          RENEW MEMBERSHIP DIALOG
      =================================================== */}

      <Dialog
        open={openRenewMember}
        onClose={() => setOpenRenewMember(false)}
        fullWidth
        maxWidth="sm"
        PaperProps={{
          sx: {
            bgcolor: "#0b111b",
            color: "#ffffff",
            border:
              "1px solid rgba(167,139,250,.28)",
            borderRadius: 4,
          },
        }}
      >
        <DialogTitle
          sx={{
            borderBottom:
              "1px solid rgba(148,163,184,.14)",
            color: "#ffffff",
          }}
        >
          <Typography variant="h6" fontWeight={900}>
            Renew Membership
          </Typography>

          <Typography
            variant="body2"
            sx={{
              mt: 0.5,
              color: "rgba(255,255,255,.68)",
            }}
          >
            {selectedMember?.name || "Member"} ·{" "}
            {selectedMember?.id || ""}
          </Typography>
        </DialogTitle>

        <DialogContent
          dividers
          sx={{
            borderColor:
              "rgba(148,163,184,.14)",

            "& .MuiTextField-root": {
              "& .MuiInputBase-root": {
                color: "#ffffff",
                bgcolor: "#0e1724",
              },

              "& .MuiInputBase-input": {
                color: "#ffffff",
              },

              "& .MuiInputLabel-root": {
                color: "#ffffff",
              },

              "& .MuiInputLabel-root.Mui-focused": {
                color: "#ffffff",
              },

              "& .MuiOutlinedInput-notchedOutline": {
                borderColor:
                  "rgba(148,163,184,.24)",
              },

              "& .MuiSelect-select": {
                color: "#ffffff",
              },

              "& .MuiSelect-icon": {
                color: "#ffffff",
              },

              "& .MuiInputAdornment-root": {
                color: "#ffffff",
              },
            },
          }}
        >
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}>
              <TextField
                select
                fullWidth
                label="Renewal Plan"
                value={renewForm.plan}
                onChange={(event) => {
                  const plan = event.target.value;

                  const fees = {
                    Monthly: "1700",
                    Quarterly: "4500",
                    "Half Year": "8000",
                    Yearly: "13999",
                  };

                  setRenewForm((current) => ({
                    ...current,
                    plan,
                    amount:
                      fees[plan] || "0",
                  }));
                }}
              >
                <MuiMenuItem value="Monthly">
                  Monthly
                </MuiMenuItem>

                <MuiMenuItem value="Quarterly">
                  Quarterly
                </MuiMenuItem>

                <MuiMenuItem value="Half Year">
                  Half Year
                </MuiMenuItem>

                <MuiMenuItem value="Yearly">
                  Yearly
                </MuiMenuItem>
              </TextField>
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                type="number"
                label="Amount Received"
                value={renewForm.amount}
                onChange={(event) =>
                  setRenewForm((current) => ({
                    ...current,
                    amount: event.target.value,
                  }))
                }
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      ₹
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                select
                fullWidth
                label="Payment Method"
                value={renewForm.paymentMethod}
                onChange={(event) =>
                  setRenewForm((current) => ({
                    ...current,
                    paymentMethod:
                      event.target.value,
                  }))
                }
              >
                <MuiMenuItem value="UPI">
                  UPI
                </MuiMenuItem>

                <MuiMenuItem value="Cash">
                  Cash
                </MuiMenuItem>
              </TextField>
            </Grid>

            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                type="date"
                label="Payment Date"
                value={renewForm.paymentDate}
                onChange={(event) =>
                  setRenewForm((current) => ({
                    ...current,
                    paymentDate:
                      event.target.value,
                  }))
                }
                InputLabelProps={{
                  shrink: true,
                }}
              />
            </Grid>
          </Grid>

          <Box
            sx={{
              mt: 2,
              p: 1.5,
              borderRadius: 2,
              bgcolor:
                "rgba(124,58,237,.08)",
              border:
                "1px solid rgba(167,139,250,.20)",
            }}
          >
            <Typography
              sx={{
                fontSize: 11,
                color:
                  "rgba(255,255,255,.68)",
              }}
            >
              Current expiry
            </Typography>

            <Typography
              sx={{
                mt: 0.3,
                fontWeight: 900,
                color: "#ffffff",
              }}
            >
              {formatDisplayDate(
                selectedMember?.expiryDate
              )}
            </Typography>

            <Typography
              sx={{
                mt: 0.7,
                fontSize: 10,
                color:
                  "rgba(255,255,255,.55)",
              }}
            >
              For an active membership, the new plan is
              added after the current expiry. For an
              expired membership, the new term starts
              from the payment date.
            </Typography>
          </Box>
        </DialogContent>

        <DialogActions
          sx={{
            p: 2,
            borderTop:
              "1px solid rgba(148,163,184,.14)",
            bgcolor: "#0b111b",
          }}
        >
          <Button
            onClick={() => setOpenRenewMember(false)}
            sx={{
              color: "#ffffff",
              textTransform: "none",
            }}
          >
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={handleRenewMembership}
            sx={{
              bgcolor: "#7c3aed",
              color: "#ffffff",
              fontWeight: 900,
              textTransform: "none",
              "&:hover": {
                bgcolor: "#6d28d9",
              },
            }}
          >
            Confirm Renewal
          </Button>
        </DialogActions>
      </Dialog>

      {/* ADD MEMBER ICON CONTRAST */}
      <style>{`
        .cuboid-app .MuiDialog-paper .MuiSvgIcon-root { color: #ffffff; }
        .cuboid-app .MuiDialog-paper .MuiInputAdornment-root,
        .cuboid-app .MuiDialog-paper .MuiInputAdornment-root .MuiSvgIcon-root { color: #ffffff !important; }
      `}</style>

      {/* ===================================================
          EDIT MEMBER DIALOG
      =================================================== */}
      <Dialog open={openEditMember} onClose={() => !savingEditMember && setOpenEditMember(false)} fullWidth maxWidth="md"
        PaperProps={{sx:{bgcolor:"#0d1522",color:"#e5e7eb",border:"1px solid rgba(129,92,246,.35)",borderRadius:4}}}>
        <DialogTitle sx={{color:"#fff",borderBottom:"1px solid #1f2a3a"}}>
          <Typography sx={{fontWeight:950,fontSize:20}}>Edit Member Details</Typography>
          <Typography sx={{color:"#94a3b8",fontSize:12,mt:.5}}>Member IDs are generated by this gym workspace.</Typography>
        </DialogTitle>
        <DialogContent dividers sx={{borderColor:"#1f2a3a",pt:2.5}}>
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}><TextField fullWidth label="Member ID" value={editMemberForm.memberId} disabled/></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth label="Name" value={editMemberForm.name} onChange={(e)=>updateEditMemberForm("name",e.target.value)}/></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth label="Phone" value={editMemberForm.phone} onChange={(e)=>updateEditMemberForm("phone",e.target.value.replace(/\D/g,"").slice(0,10))}/></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth type="email" label="Email for invoice" value={editMemberForm.email} onChange={(e)=>updateEditMemberForm("email",e.target.value)}/></Grid>
            <Grid item xs={12} md={6}><TextField select fullWidth label="Gender" value={editMemberForm.gender} onChange={(e)=>updateEditMemberForm("gender",e.target.value)}><MuiMenuItem value="Male">Male</MuiMenuItem><MuiMenuItem value="Female">Female</MuiMenuItem></TextField></Grid>
            <Grid item xs={12} md={6}><TextField select fullWidth label="Plan" value={editMemberForm.plan} onChange={(e)=>updateEditMemberForm("plan",e.target.value)}>{["Monthly","Quarterly","Half Year","Yearly"].map((v)=><MuiMenuItem key={v} value={v}>{v}</MuiMenuItem>)}</TextField></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth type="date" label="Joining Date" InputLabelProps={{shrink:true}} value={editMemberForm.joiningDate} onChange={(e)=>updateEditMemberForm("joiningDate",e.target.value)}/></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth type="date" label="Expiry Date" InputLabelProps={{shrink:true}} value={editMemberForm.expiryDate} onChange={(e)=>updateEditMemberForm("expiryDate",e.target.value)}/></Grid>
            <Grid item xs={12} md={4}><TextField fullWidth type="number" label="Plan Fee" value={editMemberForm.planFee} onChange={(e)=>updateEditMemberForm("planFee",e.target.value)}/></Grid>
            <Grid item xs={12} md={4}><TextField fullWidth type="number" label="Fee Received" value={editMemberForm.feeReceived} onChange={(e)=>updateEditMemberForm("feeReceived",e.target.value)}/></Grid>
            <Grid item xs={12} md={4}><TextField select fullWidth label="Payment Method" value={editMemberForm.paymentMethod} onChange={(e)=>updateEditMemberForm("paymentMethod",e.target.value)}>{Array.from(new Set(["UPI","Cash",editMemberForm.paymentMethod].filter(Boolean))).map((method)=><MuiMenuItem key={method} value={method}>{method}</MuiMenuItem>)}</TextField></Grid>
            <Grid item xs={12} md={4}><TextField fullWidth label="Transaction / UTR ID" value={editMemberForm.transactionId} onChange={(e)=>updateEditMemberForm("transactionId",e.target.value.trim())}/></Grid>
             <Grid item xs={12} md={4}><TextField select fullWidth label="Payment Status" value={editMemberForm.paymentStatus} onChange={(e)=>updateEditMemberForm("paymentStatus",e.target.value)}><MuiMenuItem value="Paid">Paid</MuiMenuItem><MuiMenuItem value="Partial">Partial</MuiMenuItem><MuiMenuItem value="Pending">Pending</MuiMenuItem></TextField></Grid>
            <Grid item xs={12} md={4}><TextField fullWidth type="date" label="Payment Date" InputLabelProps={{shrink:true}} value={editMemberForm.paymentDate} onChange={(e)=>updateEditMemberForm("paymentDate",e.target.value)}/></Grid>
            <Grid item xs={12} md={4}><TextField select fullWidth label="Status" value={editMemberForm.status} onChange={(e)=>updateEditMemberForm("status",e.target.value)}><MuiMenuItem value="Active">Active</MuiMenuItem><MuiMenuItem value="Pending">Pending</MuiMenuItem><MuiMenuItem value="Expired">Expired</MuiMenuItem></TextField></Grid>
            <Grid item xs={12} md={6}><FormControlLabel control={<Checkbox checked={editMemberForm.paymentCompleted} onChange={(e)=>updateEditMemberForm("paymentCompleted",e.target.checked)}/>} label="Payment completed"/></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{p:2,borderTop:"1px solid #1f2a3a"}}>
          <Button onClick={()=>setOpenEditMember(false)} disabled={savingEditMember} sx={{color:"#94a3b8",textTransform:"none"}}>Cancel</Button>
          <Button variant="contained" startIcon={savingEditMember?<CircularProgress size={17} color="inherit"/>:<Save/>} onClick={handleUpdateMember} disabled={savingEditMember} sx={{bgcolor:"#7c3aed",fontWeight:900,textTransform:"none","&:hover":{bgcolor:"#6d28d9"}}}>{savingEditMember?"Saving...":"Save Changes"}</Button>
        </DialogActions>
      </Dialog>

      {/* ===================================================
          ADD MEMBER DIALOG
      =================================================== */}

      <Dialog
        open={openAddMember}
        onClose={() =>
          setOpenAddMember(false)
        }
        fullWidth
        maxWidth="md"
        PaperProps={{
          sx: {
            bgcolor: "#ffffff",
            color: "#111111",
            border: "1px solid rgba(129, 92, 246, .35)",
            borderRadius: 4,
            boxShadow: "0 30px 100px rgba(0,0,0,.65)",
          },
        }}
      >
        <DialogTitle
          sx={{
            borderBottom: "1px solid #d1d5db",
            color: "#111111",
            "& .MuiTypography-root": {
              color: "#111111",
            },
          }}
        >
          <Typography
            variant="h5"
            fontWeight="bold"
          >
            Add New Member
          </Typography>

          <Typography
            color="text.secondary"
            variant="body2"
          >
            Member ID:{" "}
            {nextMemberId}
          </Typography>
        </DialogTitle>

        <DialogContent
          dividers
          sx={{
            bgcolor: "#ffffff",
            color: "#111111",
            borderColor: "#d1d5db",
            "& .MuiTextField-root": {
              "& .MuiInputBase-root": {
                color: "#111111",
                bgcolor: "#ffffff",
              },
              "& .MuiInputBase-input": {
                color: "#111111",
                WebkitTextFillColor: "#111111",
                caretColor: "#111111",
              },
              "& .MuiInputBase-input::placeholder": {
                color: "#6b7280",
                opacity: 1,
              },
              "& .MuiInputLabel-root": {
                color: "#111111",
                fontWeight: 700,
              },
              "& .MuiInputLabel-root.Mui-focused": {
                color: "#111111",
              },
              "& .MuiOutlinedInput-notchedOutline": {
                borderColor: "#9ca3af",
              },
              "& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline": {
                borderColor: "#374151",
              },
              "& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline": {
                borderColor: "#111111",
                borderWidth: "2px",
              },
              "& .MuiSelect-select": {
                color: "#111111",
              },
              "& .MuiSelect-icon": {
                color: "#111111",
              },
              "& .MuiInputAdornment-root": {
                color: "#111111",
              },
              "& .MuiInputAdornment-root *": {
                color: "#111111",
              },
              "& .MuiSvgIcon-root": {
                color: "#111111",
              },
              "& .MuiOutlinedInput-root.Mui-disabled": {
                bgcolor: "#f3f4f6",
                opacity: 1,
              },
              "& .MuiOutlinedInput-root.Mui-disabled .MuiInputBase-input": {
                color: "#111111 !important",
                WebkitTextFillColor: "#111111 !important",
                opacity: 1,
              },
              "& .MuiInputLabel-root.Mui-disabled": {
                color: "#374151 !important",
              },
              "& .MuiFormHelperText-root": {
                color: "#4b5563 !important",
              },
              "& input::-webkit-calendar-picker-indicator": {
                filter: "brightness(0)",
                opacity: 0.85,
              },
            },
            "& .MuiFormControlLabel-label": {
              color: "#111111",
            },
            "& .MuiTypography-root": {
              color: "#111111",
            },
            "& .MuiSvgIcon-root": {
              color: "#111111",
            },
          }}
        >
          {/* PHOTO */}

          <Box
            sx={{
              mb: 3,
              textAlign: "center",
            }}
          >
            {form.photo ? (
              <Avatar
                src={form.photo}
                sx={{
                  width: 110,
                  height: 110,
                  mx: "auto",
                }}
              />
            ) : (
              <Avatar
                sx={{
                  width: 110,
                  height: 110,
                  mx: "auto",
                  bgcolor: "#e3f2fd",
                  color: "#030c16",
                }}
              >
                <PhotoCamera fontSize="large" />
              </Avatar>
            )}

            <Button
              component="label"
              variant="outlined"
              sx={{
                mt: 2,
                color: "#ffffff",
                borderColor: "rgba(234, 239, 240, 0.28)",
                "&:hover": {
                  borderColor: "#ffffff",
                  bgcolor: "rgba(195, 217, 217, 0.04)",
                },
                "& .MuiSvgIcon-root": {
                  color: "#ffffff",
                },
              }}
              startIcon={<PhotoCamera sx={{ color: "#ffffff" }} />}
            >
              Upload Photo

              <input
                hidden
                type="file"
                accept="image/*"
                onChange={
                  handlePhoto
                }
              />
            </Button>
          </Box>

          <Grid
            container
            spacing={2}
          >
            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                label="Member ID"
                value={
                  nextMemberId
                }
                disabled
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                required
                label="Name"
                value={
                  form.name
                }
                onChange={(e) =>
                  updateForm(
                    "name",
                    e.target.value
                  )
                }
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                required
                label="Phone"
                value={
                  form.phone
                }
                onChange={(e) =>
                  updateForm(
                    "phone",
                    e.target.value
                  )
                }
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                select
                fullWidth
                label="Plan"
                value={
                  form.plan
                }
                onChange={(e) =>
                  handlePlanChange(
                    e.target.value
                  )
                }
              >
                <MuiMenuItem value="Monthly">
                  Monthly
                </MuiMenuItem>

                <MuiMenuItem value="Quarterly">
                  Quarterly
                </MuiMenuItem>

                <MuiMenuItem value="Half Year">
                  Half Year
                </MuiMenuItem>

                <MuiMenuItem value="Yearly">
                  Yearly
                </MuiMenuItem>
              </TextField>
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="email"
                label="Email for invoice"
                value={form.email}
                onChange={(e) => updateForm("email", e.target.value)}
                helperText="Invoice email requires a member address and SMTP configuration on the server."
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                select
                fullWidth
                required
                label="Gender"
                value={form.gender}
                onChange={(e) => updateForm("gender", e.target.value)}
              >
                <MuiMenuItem value="Male">Male</MuiMenuItem>
                <MuiMenuItem value="Female">Female</MuiMenuItem>
              </TextField>
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                type="date"
                label="Joining Date"
                InputLabelProps={{
                  shrink: true,
                }}
                value={
                  form.joiningDate
                }
                onChange={(e) =>
                  updateForm(
                    "joiningDate",
                    e.target.value
                  )
                }
              />
              <Typography
                sx={{
                  mt: 0.6,
                  ml: 0.5,
                  fontSize: 11,
                  color: "rgba(255,255,255,.55)",
                }}
              >
                Expiry updates automatically according to the selected plan.
              </Typography>
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                type="date"
                label="Expiry Date"
                InputLabelProps={{
                  shrink: true,
                }}
                value={expiryDate}
                disabled
                helperText="Automatic: joining date + selected plan duration"
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                type="number"
                label="Plan Fee"
                value={
                  form.planFee
                }
                onChange={(e) =>
                  updateForm(
                    "planFee",
                    e.target.value
                  )
                }
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      ₹
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                fullWidth
                type="number"
                label="Fee Received"
                value={
                  form.feeReceived
                }
                onChange={(e) =>
                  updateForm(
                    "feeReceived",
                    e.target.value
                  )
                }
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      ₹
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                select
                fullWidth
                label="Payment Method"
                helperText="Choose UPI or Cash when payment is received."
                value={
                  form.paymentMethod
                }
                onChange={(e) =>
                  updateForm(
                    "paymentMethod",
                    e.target.value
                  )
                }
              >
                <MuiMenuItem value="">
                  No payment received
                </MuiMenuItem>
                <MuiMenuItem value="UPI">
                  UPI
                </MuiMenuItem>

                <MuiMenuItem value="Cash">
                  Cash
                </MuiMenuItem>
              </TextField>
            </Grid>

            <Grid
              item
              xs={12}
              md={6}
            >
              <TextField
                select
                fullWidth
                label="Payment Status"
                value={
                  form.paymentStatus
                }
                onChange={(e) => setForm((current) => ({
                  ...current,
                  paymentStatus: e.target.value,
                  paymentMethod: e.target.value === "Pending" ? "" : current.paymentMethod,
                  feeReceived: e.target.value === "Pending"
                    ? "0"
                    : current.feeReceived === "0"
                      ? current.planFee
                      : current.feeReceived,
                }))}
              >
                <MuiMenuItem value="Paid">
                  Paid
                </MuiMenuItem>

                <MuiMenuItem value="Partial">
                  Partial
                </MuiMenuItem>

                <MuiMenuItem value="Pending">
                  Pending
                </MuiMenuItem>
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>

        <DialogActions sx={{ p: 2, borderTop: "1px solid #d1d5db", bgcolor: "#ffffff" }}>
          <Button
            onClick={() =>
              setOpenAddMember(false)
            }
          >
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={
              handleRegister
            }
            sx={{
              bgcolor: "#7c3aed",
              color: "#ffffff",
              fontWeight: 900,
              textTransform: "none",
              "&:hover": { bgcolor: "#6d28d9" },
              "& .MuiSvgIcon-root": { color: "#ffffff" },
            }}
            startIcon={<PersonAdd sx={{ color: "#ffffff" }} />}
          >
            Register Member
          </Button>
        </DialogActions>
      </Dialog>

      <Drawer
        anchor="right"
        open={openMemberBot}
        onClose={() => setOpenMemberBot(false)}
        sx={{ zIndex: 1400 }}
        PaperProps={{
          sx: {
            width: { xs: "100%", sm: 460 },
            maxWidth: "100%",
            height: "100%",
            overflow: "hidden",
            bgcolor: "#f8fafc",
          },
        }}
      >
        <MemberAssistantBot
          gymName={gym?.name}
          onSubmit={registerMemberFromBot}
          onClose={() => setOpenMemberBot(false)}
        />
      </Drawer>
    </Box>
  );
}

/* =========================================================
   WHATSAPP PAGE
========================================================= */

/* eslint-disable react/prop-types */
function GymSubscriptionPage({ gym, onGymUpdated }) {
  const [billing, setBilling] = useState(null);
  const [references, setReferences] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function loadBilling(showLoading = false) {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const response = await authFetch(`${API_URL}/api/billing/current`);
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not load subscription details.");
      setBilling(data);
      if (data.gym) onGymUpdated(data.gym);
    } catch (loadError) {
      setError(loadError.message || "Could not load subscription details.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadBilling(true); }, []);

  async function createInvoice() {
    setBusy("invoice");
    setError("");
    setMessage("");
    try {
      const response = await authFetch(`${API_URL}/api/billing/invoices`, {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({}),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not create an invoice.");
      setMessage("Invoice created. Complete the transfer and submit its payment reference below.");
      await loadBilling();
    } catch (requestError) {
      setError(requestError.message || "Could not create an invoice.");
      await loadBilling();
    } finally {
      setBusy("");
    }
  }

  async function submitPayment(invoiceId) {
    setBusy(invoiceId);
    setError("");
    setMessage("");
    try {
      const response = await authFetch(`${API_URL}/api/billing/invoices/${encodeURIComponent(invoiceId)}/payment`, {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({paymentReference:references[invoiceId] || ""}),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not submit payment reference.");
      setMessage("Payment reference submitted. Access is restored after the platform administrator verifies payment.");
      await loadBilling();
    } catch (paymentError) {
      setError(paymentError.message || "Could not submit payment reference.");
    } finally {
      setBusy("");
    }
  }

  const activeGym = billing?.gym || gym || {};
  const planPrice = activeGym.subscription_plan === "biometric"
    ? 300
    : Number(activeGym.standard_monthly_price) || 0;
  const status = activeGym.subscription_status || "trialing";
  const dateLabel = (value) => value
    ? new Date(String(value).includes("T") ? value : `${String(value).replace(" ", "T")}Z`)
      .toLocaleDateString("en-IN", {day:"2-digit",month:"short",year:"numeric"})
    : "Not set";

  return (
    <Box sx={{maxWidth:1000,mx:"auto"}}>
      <Box sx={{mb:2}}>
        <Typography sx={{fontSize:{xs:24,sm:30},fontWeight:950}}>Subscription & billing</Typography>
        <Typography sx={{color:"#64748b",mt:.4,fontSize:13}}>Manage your gym workspace plan and monthly renewal.</Typography>
      </Box>
      {error && <Card sx={{mb:2,p:1.5,border:"1px solid #fecaca"}}><Typography role="alert" color="error">{error}</Typography></Card>}
      {message && <Card sx={{mb:2,p:1.5,border:"1px solid #bbf7d0"}}><Typography color="success.main">{message}</Typography></Card>}
      {loading ? <Box sx={{display:"grid",placeItems:"center",py:5}}><CircularProgress/></Box> : (
        <>
          <Card className="cuboid-card" sx={{mb:2}}>
            <CardContent>
              <Stack direction={{xs:"column",sm:"row"}} justifyContent="space-between" alignItems={{xs:"stretch",sm:"center"}} spacing={2}>
                <Box>
                  <Typography sx={{fontWeight:900,fontSize:17}}>{activeGym.name || "Your gym"} · {activeGym.subscription_plan === "biometric" ? "Biometric" : "Standard"}</Typography>
                  <Typography sx={{color:"#64748b",fontSize:12,mt:.5}}>
                    Status: {status.replace("_"," ")} · {status==="trialing" ? "Trial ends" : "Paid through"} {dateLabel(status==="trialing" ? activeGym.trial_ends_at : activeGym.subscription_period_end)}
                  </Typography>
                  <Typography sx={{fontWeight:900,fontSize:24,mt:1}}>₹{planPrice.toLocaleString("en-IN")} <Typography component="span" sx={{fontSize:12,color:"#64748b"}}>/ month</Typography></Typography>
                  <Typography sx={{color:"#64748b",fontSize:11,mt:.4}}>
                    {activeGym.subscription_plan==="biometric" ? "Biometric subscription. Your gym supplies the supported face/fingerprint device." : "Standard price is configured by the platform administrator."}
                  </Typography>
                </Box>
                <Button variant="contained" disabled={busy==="invoice" || planPrice<=0} onClick={createInvoice}>
                  {busy==="invoice" ? "Creating invoice..." : "Create monthly invoice"}
                </Button>
              </Stack>
              {activeGym.subscription_locked && (
                <Typography role="alert" sx={{mt:2,color:"#b91c1c",fontWeight:800}}>
                  Workspace access is paused. Submit payment and contact the platform administrator for verification.
                </Typography>
              )}
              {planPrice<=0 && activeGym.subscription_plan!=="biometric" && (
                <Typography sx={{mt:1.5,color:"#b45309",fontSize:12}}>Your Standard plan price is not configured. Contact the platform administrator to set it before requesting an invoice.</Typography>
              )}
            </CardContent>
          </Card>

          <Card className="cuboid-card" sx={{mb:2}}>
            <CardContent>
              <Typography sx={{fontWeight:900,fontSize:16,mb:1}}>Manual payment instructions</Typography>
              <Typography sx={{whiteSpace:"pre-line",color:"#64748b",fontSize:13}}>
                {billing?.paymentInstructions || "Payment instructions are not configured. Contact your platform administrator before making a transfer."}
              </Typography>
            </CardContent>
          </Card>

          <Card className="cuboid-card">
            <CardContent>
              <Typography sx={{fontWeight:900,fontSize:16,mb:1}}>Invoices & payment history</Typography>
              {!billing?.invoices?.length ? (
                <Typography sx={{color:"#64748b",py:2,fontSize:13}}>No subscription invoices yet.</Typography>
              ) : billing.invoices.map((invoice)=>(
                <Box key={invoice.id} sx={{py:1.5,borderTop:"1px solid #e2e8f0"}}>
                  <Stack direction={{xs:"column",sm:"row"}} justifyContent="space-between" spacing={1}>
                    <Box>
                      <Typography sx={{fontWeight:850}}>₹{Number(invoice.amount).toLocaleString("en-IN")} · {invoice.plan}</Typography>
                      <Typography sx={{fontSize:11,color:"#64748b"}}>{invoice.period_start} — {invoice.period_end} · {invoice.status.replaceAll("_"," ")}</Typography>
                      {invoice.payment_reference && <Typography sx={{fontSize:11,color:"#64748b"}}>Payment ref: {invoice.payment_reference}</Typography>}
                    </Box>
                  </Stack>
                  {invoice.status==="awaiting_payment" && (
                    <Stack direction={{xs:"column",sm:"row"}} spacing={1} sx={{mt:1}}>
                      <TextField
                        size="small"
                        fullWidth
                        label="Bank/UPI transfer reference"
                        value={references[invoice.id] || ""}
                        onChange={(event)=>setReferences((current)=>({...current,[invoice.id]:event.target.value}))}
                      />
                      <Button variant="outlined" disabled={busy===invoice.id} onClick={()=>submitPayment(invoice.id)}>Submit reference</Button>
                    </Stack>
                  )}
                  {invoice.status==="payment_submitted" && <Typography sx={{fontSize:12,color:"#b45309",mt:1}}>Payment submitted; awaiting administrator verification.</Typography>}
                </Box>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </Box>
  );
}

/* eslint-enable react/prop-types */
function WhatsAppPage({
  members,
  selectedMembers,
  message,
  filter,
  setFilter,
  setMessage,
  onToggle,
  onSelectAll,
  onClearAll,
  onSend,
  onSendSingle,
}) {
  const [directNumber, setDirectNumber] = useState("");
  const [directName, setDirectName] = useState("");
  const [directMessage, setDirectMessage] = useState("");
  const [directError, setDirectError] = useState("");
  const allSelected =
    members.length > 0 &&
    members.every((member) =>
      selectedMembers.includes(
        member.id
      )
    );

  function sendDirectWhatsApp() {
    const number = getWhatsAppNumber(directNumber);
    if (!number) {
      setDirectError("Enter a valid 10-digit Indian number or an international number with country code.");
      return;
    }
    if (!directMessage.trim()) {
      setDirectError("Write a message before opening WhatsApp.");
      return;
    }

    setDirectError("");
    const preparedMessage = prepareWhatsAppMessage(directMessage, {
      name: directName.trim(),
      id: "",
      phone: directNumber.trim(),
      plan: "",
      expiryDate: "",
    });
    const url = `https://wa.me/${number}?text=${encodeURIComponent(preparedMessage)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <Box className="cuboid-whatsapp">
      <Box sx={{ mb: 3 }}>
        <Typography
          variant="h4"
          fontWeight="bold"
        >
          WhatsApp Messages
        </Typography>

        <Typography
          color="text.secondary"
          sx={{ mt: 0.5 }}
        >
          Select multiple members and
          send personalized WhatsApp
          messages.
        </Typography>
      </Box>

      <Grid
        container
        spacing={3}
      >
        {/* =================================================
            MESSAGE BOX
        ================================================= */}

        <Grid
          item
          xs={12}
          md={5}
        >
          <Card
            className="cuboid-whatsapp-card"
            sx={{
              borderRadius: 3,
              height: "100%",
            }}
          >
            <CardContent>
              <Box className="cuboid-whatsapp-header">
                <Box className="cuboid-whatsapp-icon">
                  <Message />
                </Box>
                <Box>
                  <Typography className="cuboid-whatsapp-title" variant="h6" fontWeight="bold">
                    Write Message
                  </Typography>
                  <Typography className="cuboid-whatsapp-subtitle">
                    Compose and send personalized member communication
                  </Typography>
                </Box>
              </Box>

              <TextField
                fullWidth
                multiline
                minRows={12}
                label="WhatsApp Message"
                placeholder="Write your message..."
                value={message}
                onChange={(e) =>
                  setMessage(
                    e.target.value
                  )
                }
              />

              <Typography
                variant="body2"
                color="text.secondary"
                sx={{
                  mt: 2,
                  mb: 2,
                }}
              >
                Available variables:
              </Typography>

              <Box
                sx={{
                  display: "flex",
                  gap: 1,
                  flexWrap: "wrap",
                  mb: 3,
                }}
              >
                <Chip className="whatsapp-variable"
                  label="{name}"
                  size="small"
                />

                <Chip className="whatsapp-variable"
                  label="{id}"
                  size="small"
                />

                <Chip className="whatsapp-variable"
                  label="{phone}"
                  size="small"
                />

                <Chip className="whatsapp-variable"
                  label="{plan}"
                  size="small"
                />

                <Chip className="whatsapp-variable"
                  label="{expiry}"
                  size="small"
                />
              </Box>

              <Box sx={{ mb: 2.5, p: 2, border: "1px solid #e2e8f0", borderRadius: 2.5, bgcolor: "#f8fafc" }}>
                <Typography fontWeight={800} sx={{ mb: 1 }}>Send directly to a WhatsApp number</Typography>
                <Stack spacing={1.25}>
                  <TextField
                    fullWidth
                    size="small"
                    type="tel"
                    label="Recipient WhatsApp number"
                    placeholder="+91 98765 43210"
                    value={directNumber}
                    onChange={(event) => {
                      setDirectNumber(event.target.value);
                      setDirectError("");
                    }}
                  />
                  <TextField
                    fullWidth
                    size="small"
                    label="Recipient name (optional)"
                    value={directName}
                    onChange={(event) => setDirectName(event.target.value)}
                  />
                  <TextField
                    fullWidth
                    multiline
                    minRows={3}
                    label="Message for this recipient"
                    placeholder="Write the WhatsApp message..."
                    value={directMessage}
                    onChange={(event) => {
                      setDirectMessage(event.target.value);
                      setDirectError("");
                    }}
                  />
                  {directError && <Typography role="alert" color="error" variant="body2">{directError}</Typography>}
                  <Button
                    fullWidth
                    variant="outlined"
                    startIcon={<WhatsApp />}
                    onClick={sendDirectWhatsApp}
                    disabled={!directNumber.trim() || !directMessage.trim()}
                  >
                    Open WhatsApp for this number
                  </Button>
                  <Typography variant="caption" color="text.secondary">
                    Use {"{name}"} in the message to insert the optional recipient name. Review the message in WhatsApp and tap Send there.
                  </Typography>
                </Stack>
              </Box>

              <Button
                className="whatsapp-send"
                fullWidth
                variant="contained"
                size="large"
                startIcon={<WhatsApp />}
                disabled={
                  selectedMembers.length ===
                  0
                }
                onClick={onSend}
                sx={{
                  py: 1.5,
                  textTransform:
                    "none",
                  fontWeight: "bold",
                }}
              >
                Send to{" "}
                {selectedMembers.length}{" "}
                Selected
              </Button>

              <Typography
                variant="caption"
                color="text.secondary"
                sx={{
                  display: "block",
                  mt: 2,
                }}
              >
                WhatsApp Web/App will open
                for the selected members.
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        {/* =================================================
            MEMBER SELECTOR
        ================================================= */}

        <Grid
          item
          xs={12}
          md={7}
        >
          <Card
            className="cuboid-whatsapp-card"
            sx={{
              borderRadius: 3,
            }}
          >
            <CardContent>
              <Box
                sx={{
                  display: "flex",
                  justifyContent:
                    "space-between",
                  alignItems:
                    "center",
                  gap: 2,
                  flexWrap: "wrap",
                  mb: 2,
                }}
              >
                <Box>
                  <Typography
                    className="cuboid-whatsapp-title"
                    variant="h6"
                    fontWeight="bold"
                  >
                    Select Members
                  </Typography>

                  <Typography
                    variant="body2"
                    color="text.secondary"
                  >
                    {
                      selectedMembers.length
                    }{" "}
                    selected
                  </Typography>
                </Box>

                <TextField
                  select
                  size="small"
                  label="Filter"
                  value={filter}
                  onChange={(e) =>
                    setFilter(
                      e.target.value
                    )
                  }
                  sx={{
                    minWidth: 160,
                  }}
                >
                  <MuiMenuItem value="All">
                    All Members
                  </MuiMenuItem>

                  <MuiMenuItem value="Active">
                    Active
                  </MuiMenuItem>

                  <MuiMenuItem value="Expiring">
                    Expiring Soon
                  </MuiMenuItem>

                  <MuiMenuItem value="Expired">
                    Expired
                  </MuiMenuItem>
                </TextField>
              </Box>

              <Box
                sx={{
                  display: "flex",
                  gap: 1,
                  mb: 2,
                }}
              >
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={
                    <SelectAll />
                  }
                  onClick={
                    onSelectAll
                  }
                  disabled={
                    members.length === 0
                  }
                >
                  Select All
                </Button>

                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  startIcon={
                    <ClearAll />
                  }
                  onClick={
                    onClearAll
                  }
                >
                  Clear
                </Button>
              </Box>

              <Box
                className="whatsapp-table-shell"
                sx={{
                  borderRadius: 2,
                  overflow: "hidden",
                }}
              >
                {members.length === 0 ? (
                  <Box
                    sx={{
                      textAlign:
                        "center",
                      py: 6,
                    }}
                  >
                    <Typography
                      color="text.secondary"
                    >
                      No members found.
                    </Typography>
                  </Box>
                ) : (
                  <>
                    <Box
                      className="whatsapp-member-head"
                      sx={{
                        display:
                          "grid",
                        gridTemplateColumns:
                          "50px 1fr 130px 120px 110px",
                        gap: 1,
                        alignItems:
                          "center",
                        px: 2,
                        py: 1.5,
                        bgcolor:
                          "#f8fafc",
                        borderBottom:
                          "1px solid #e5e7eb",
                        fontWeight:
                          "bold",
                        fontSize: 13,
                      }}
                    >
                      <Checkbox
                        checked={
                          allSelected
                        }
                        onChange={() => {
                          if (
                            allSelected
                          ) {
                            onClearAll();
                          } else {
                            onSelectAll();
                          }
                        }}
                      />

                      <span>
                        Member
                      </span>

                      <span>
                        Phone
                      </span>

                      <span>
                        Status
                      </span>

                      <span>
                        Action
                      </span>
                    </Box>

                    {members.map(
                      (member) => {
                        const selected =
                          selectedMembers.includes(
                            member.id
                          );

                        return (
                          <Box
                            key={
                              member.id
                            }
                            className={`whatsapp-member-row${selected ? " is-selected" : ""}`}
                            sx={{
                              display:
                                "grid",
                              gridTemplateColumns:
                                "50px 1fr 130px 120px 110px",
                              gap: 1,
                              alignItems:
                                "center",
                              px: 2,
                              py: 1.5,
                              borderBottom:
                                "1px solid #eee",

                            }}
                          >
                            <Checkbox
                              checked={
                                selected
                              }
                              onChange={() =>
                                onToggle(
                                  member.id
                                )
                              }
                            />

                            <Box>
                              <Typography
                                fontWeight="600"
                              >
                                {
                                  member.name
                                }
                              </Typography>

                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                {
                                  member.id
                                }
                              </Typography>
                            </Box>

                            <Typography
                              variant="body2"
                            >
                              {
                                member.phone
                              }
                            </Typography>

                            <Chip
                              label={
                                member.status
                              }
                              size="small"
                              color={
                                member.status ===
                                "Active"
                                  ? "success"
                                  : "error"
                              }
                            />

                            <Button
                              className="whatsapp-single"
                              size="small"
                              variant="outlined"
                              startIcon={
                                <WhatsApp />
                              }
                              onClick={() =>
                                onSendSingle(
                                  member
                                )
                              }
                              sx={{
                                textTransform:
                                  "none",
                              }}
                            >
                              Send
                            </Button>
                          </Box>
                        );
                      }
                    )}
                  </>
                )}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}

/* =========================================================
   MEMBERS CARD
========================================================= */

/* eslint-disable react/prop-types */
function MembersCard({
  members,
  search,
  setSearch,
  onAdd,
  onBotAdd,
  onDelete,
  onMemberClick,
  onExport,
  exporting,
  exportError,
}) {
  return (
    <Box className="cuboid-card" sx={{ borderRadius:3, bgcolor:"rgba(11,18,32,.88)", border:"1px solid #1c293d", overflow:"hidden" }}>
      <Box sx={{p:{xs:1.8,sm:2.2},display:"flex",justifyContent:"space-between",alignItems:"center",gap:2,flexWrap:"wrap",borderBottom:"1px solid #1b2638"}}>
        <Box><Typography sx={{fontWeight:950,fontSize:15}}>Member Directory</Typography><Typography sx={{fontSize:10,color:"#64748b",mt:.3}}>{members.length} members · Click a member to open full profile</Typography></Box>
        <Box sx={{display:"flex",gap:1,alignItems:"center",flexWrap:"wrap"}}>
          <TextField size="small" placeholder="Search members..." value={search} onChange={(e)=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><Search sx={{color:"#64748b"}}/></InputAdornment>}} sx={{minWidth:{xs:180,sm:240},"& .MuiOutlinedInput-root":{bgcolor:"#0a101c",color:"#e5e7eb","& fieldset":{borderColor:"#243043"}}}} />
          <Button variant="contained" startIcon={<PersonAdd/>} onClick={onAdd} sx={{textTransform:"none",fontWeight:900,bgcolor:"#7c3aed",borderRadius:2,"&:hover":{bgcolor:"#6d28d9"}}}>Add Member</Button>
          <Button variant="outlined" startIcon={<Message/>} onClick={onBotAdd} sx={{textTransform:"none",fontWeight:900,color:"#c4b5fd",borderColor:"#7c3aed",borderRadius:2,"&:hover":{borderColor:"#a78bfa",bgcolor:"rgba(124,58,237,.1)"}}}>Add via Bot</Button>
          <Button variant="outlined" startIcon={exporting ? <CircularProgress size={16}/> : <FileDownload />} onClick={onExport} disabled={exporting} sx={{ textTransform: "none", fontWeight: 800 }}>
            Export Excel
          </Button>
        </Box>
      </Box>
      {exportError && <Typography role="alert" sx={{ px: 2, py: 1, color: "#b91c1c" }}>{exportError}</Typography>}
      <MemberTable members={members} onDelete={onDelete} onMemberClick={onMemberClick}/>
    </Box>
  );
}
/* eslint-enable react/prop-types */

/* =========================================================
   EXPIRED MEMBERS
========================================================= */

function ExpiredMembersCard({
  members,
  search,
  setSearch,
  onDelete,
}) {
  const filtered = members.filter(
    (member) => {
      const value = search
        .trim()
        .toLowerCase();

      if (!value) return true;

      return (
        String(member.id || "")
          .toLowerCase()
          .includes(value) ||
        String(member.name || "")
          .toLowerCase()
          .includes(value) ||
        String(member.phone || "")
          .toLowerCase()
          .includes(value)
      );
    }
  );

  return (
    <Card
      sx={{
        mt: 1,
        borderRadius: 3,
      }}
    >
      <CardContent>
        <Box
          sx={{
            display: "flex",
            justifyContent:
              "space-between",
            alignItems: "center",
            mb: 3,
            gap: 2,
            flexWrap: "wrap",
          }}
        >
          <Box>
            <Typography
              variant="h5"
              fontWeight="600"
            >
              Expired Members
            </Typography>

            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ mt: 0.5 }}
            >
              Members whose membership
              expiry date has passed.
            </Typography>
          </Box>

          <TextField
            size="small"
            placeholder="Search expired members..."
            value={search}
            onChange={(e) =>
              setSearch(
                e.target.value
              )
            }
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Search />
                </InputAdornment>
              ),
            }}
          />
        </Box>

        {filtered.length === 0 ? (
          <EmptyState
            title="No expired members"
            text="Everyone currently has an active membership."
          />
        ) : (
          <MemberTable
            members={filtered}
            onDelete={onDelete}
          />
        )}
      </CardContent>
    </Card>
  );
}

/* =========================================================
   EXPIRING SOON
========================================================= */

function ExpiringSoonCard({
  members,
  onDelete,
}) {
  return (
    <Card
      sx={{
        mt: 1,
        borderRadius: 3,
      }}
    >
      <CardContent>
        <Typography
          variant="h5"
          fontWeight="600"
        >
          Expiring in Next 3 Days
        </Typography>

        <Typography
          color="text.secondary"
          sx={{
            mt: 0.5,
            mb: 3,
          }}
        >
          Members whose membership will
          expire within the next 3 days.
        </Typography>

        {members.length === 0 ? (
          <EmptyState
            title="No memberships expiring soon"
            text="There are no memberships expiring in the next 3 days."
          />
        ) : (
          <MemberTable
            members={members}
            onDelete={onDelete}
          />
        )}
      </CardContent>
    </Card>
  );
}

/* =========================================================
   MEMBER TABLE
========================================================= */

function MemberTable({ members, onDelete, onMemberClick }) {
  return (
    <Box sx={{overflowX:"auto"}}>
      <Box sx={{ display:{xs:"none",md:"block"}, minWidth:900 }}>
        <Box sx={{display:"grid",gridTemplateColumns:"95px 1.15fr 105px 105px 120px 120px 95px 95px",gap:1,px:2,py:1.3,color:"#64748b",fontSize:9,fontWeight:900,letterSpacing:1,textTransform:"uppercase",borderBottom:"1px solid #182235"}}>
          <span>Member ID</span><span>Member</span><span>Plan fee</span><span>Plan</span><span>Joining Date</span><span>Expiry</span><span>Status</span><span>Actions</span>
        </Box>
        {members.length===0 ? <Box sx={{textAlign:"center",py:7,color:"#64748b"}}><Typography sx={{color:"#64748b"}}>No members found.</Typography></Box> : members.map((member,i)=>(
          <Box key={member.id} className="cuboid-hover" onClick={()=>onMemberClick?.(member)} sx={{display:"grid",gridTemplateColumns:"95px 1.15fr 105px 105px 120px 120px 95px 95px",gap:1,alignItems:"center",px:2,py:1.45,borderBottom:"1px solid #111a29",cursor:"pointer",animation:`cuboidRise ${.12+i*.05}s ease both`}}>
            <Typography sx={{fontSize:10,color:"#8b5cf6",fontWeight:900}}>{member.id}</Typography>
            <Box sx={{display:"flex",alignItems:"center",gap:1.2}}>
              <Avatar src={member.photo||undefined} sx={{width:34,height:34,bgcolor:"#17122d",border:"1px solid #31235f",fontSize:12}}>{!member.photo && member.name?.charAt(0)}</Avatar>
              <Box><Typography sx={{fontSize:12,fontWeight:900}}>{member.name}</Typography><Typography sx={{fontSize:9,color:"#64748b"}}>{member.phone || "No phone"}</Typography></Box>
            </Box>
            <Typography sx={{fontSize:11,color:"#22d3ee",fontWeight:900}}>₹{Number(member.planFee || 0).toLocaleString("en-IN")}</Typography>
            <Chip label={member.plan||"—"} size="small" sx={{height:23,bgcolor:"#14102a",color:"#c4b5fd",border:"1px solid #34256a",fontSize:9,fontWeight:800}}/>
            <Typography sx={{fontSize:11,color:"#cbd5e1",fontWeight:700}}>{formatDisplayDate(member.joiningDate)}</Typography>
            <Typography sx={{fontSize:11,color:"#cbd5e1"}}>{formatDisplayDate(member.expiryDate)}</Typography>
            <Chip label={member.status||"Active"} size="small" sx={{height:22,bgcolor:member.status==="Expired"?"#2a1116":"#10261b",color:member.status==="Expired"?"#fb7185":"#4ade80",fontSize:9,fontWeight:900}}/>
            <Box sx={{display:"flex",alignItems:"center",justifyContent:"flex-end",gap:.5}}>
              <IconButton
                size="small"
                onClick={(e)=>{e.stopPropagation();onMemberClick?.(member)}}
                sx={{
                  color:"#ffffff",
                  bgcolor:"#14102a",
                  border:"1px solid #2b2250",
                  "&:hover":{bgcolor:"#21183f"}
                }}
                aria-label="View member"
              >
                <ChevronRight sx={{fontSize:18}}/>
              </IconButton>
              <IconButton
                size="small"
                onClick={(e)=>{e.stopPropagation();onDelete?.(member)}}
                sx={{
                  color:"#ffffff",
                  bgcolor:"#141018",
                  border:"1px solid #3a2430",
                  "&:hover":{bgcolor:"#2a1116",color:"#fb7185",borderColor:"#7f1d1d"}
                }}
                aria-label="Delete member"
              >
                <DeleteIcon sx={{fontSize:17}}/>
              </IconButton>
            </Box>
          </Box>
        ))}
      </Box>
      <Box sx={{ display:{xs:"block",md:"none"}, pb:1 }}>
        {members.length===0 ? (
          <Box sx={{ textAlign:"center", py:5, color:"#64748b" }}>
            <Typography sx={{ color:"#64748b" }}>No members found.</Typography>
          </Box>
        ) : members.map((member)=>(
          <Box
            key={member.id}
            onClick={()=>onMemberClick?.(member)}
            sx={{
              display:"grid",
              gridTemplateColumns:"44px minmax(0,1fr) auto",
              alignItems:"center",
              gap:1.2,
              p:1.4,
              mb:1,
              borderRadius:2.5,
              border:"1px solid #e2e8f0",
              bgcolor:"#ffffff",
              cursor:"pointer",
            }}
          >
            <Avatar src={member.photo||undefined} sx={{ width:44,height:44,bgcolor:"#ede9fe",color:"#6d28d9",border:"1px solid #ddd6fe" }}>
              {!member.photo && member.name?.charAt(0)}
            </Avatar>
            <Box sx={{ minWidth:0 }}>
              <Typography sx={{ fontSize:13,fontWeight:900,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap" }}>{member.name}</Typography>
              <Typography sx={{ fontSize:10,color:"#64748b",mt:.2 }}>{member.id} · {member.phone || "No phone"}</Typography>
              <Box sx={{ display:"flex",gap:.6,mt:.7,alignItems:"center",flexWrap:"wrap" }}>
                <Chip label={member.plan||"—"} size="small" sx={{ height:20,fontSize:8,fontWeight:900 }} />
                <Typography sx={{ fontSize:9,color:"#64748b" }}>Till {formatDisplayDate(member.expiryDate)}</Typography>
              </Box>
            </Box>
            <Box sx={{ display:"flex",flexDirection:"column",alignItems:"flex-end",gap:.5 }}>
              <Typography sx={{ fontSize:11,fontWeight:900,color:"#7c3aed" }}>₹{Number(member.planFee||0).toLocaleString("en-IN")}</Typography>
              <IconButton
                size="small"
                onClick={(e)=>{e.stopPropagation();onDelete?.(member)}}
                aria-label="Delete member"
                sx={{ width:32,height:32,color:"#ef4444",border:"1px solid #fecaca" }}
              >
                <DeleteIcon sx={{ fontSize:16 }} />
              </IconButton>
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/* =========================================================
   EMPTY STATE
========================================================= */

function EmptyState({
  title,
  text,
}) {
  return (
    <Box
      sx={{
        textAlign: "center",
        py: 8,
      }}
    >
      <CheckCircle
        sx={{
          fontSize: 50,
          color: "success.main",
        }}
      />

      <Typography
        variant="h6"
        sx={{ mt: 1 }}
      >
        {title}
      </Typography>

      <Typography color="text.secondary">
        {text}
      </Typography>
    </Box>
  );
}

/* =========================================================
   STAT CARD
========================================================= */

function StatCard({
  title,
  value,
  icon,
}) {
  return (
    <Grid
      item
      xs={12}
      sm={6}
      md={3}
    >
      <Card
        sx={{
          borderRadius: 3,
          height: "100%",
        }}
      >
        <CardContent>
          <Box
            sx={{
              display: "flex",
              justifyContent:
                "space-between",
              alignItems: "center",
            }}
          >
            <Box>
              <Typography
                color="text.secondary"
                variant="body2"
              >
                {title}
              </Typography>

              <Typography
                variant="h4"
                fontWeight="bold"
                sx={{ mt: 1 }}
              >
                {value}
              </Typography>
            </Box>

            <Avatar
              sx={{
                bgcolor: "#e3f2fd",
                color: "#1976d2",
              }}
            >
              {icon}
            </Avatar>
          </Box>
        </CardContent>
      </Card>
    </Grid>
  );
}

/* =========================================================
   SIDEBAR ITEM
========================================================= */

function SidebarItem({
  icon,
  text,
  active,
  onClick,
}) {
  return (
    <ListItemButton
      onClick={onClick}
      sx={{
        borderRadius: 2,
        mb: 0.5,
        bgcolor: active
          ? "#1976d2"
          : "transparent",
        "&:hover": {
          bgcolor: active
            ? "#1976d2"
            : "#1f2937",
        },
      }}
    >
      <ListItemIcon
        sx={{
          color: "white",
          minWidth: 42,
        }}
      >
        {icon}
      </ListItemIcon>

      <ListItemText
        primary={text}
      />
    </ListItemButton>
  );
}

/* =========================================================
   SECTION
========================================================= */

function Section({
  title,
  children,
}) {
  return (
    <Card
      sx={{
        p: 4,
        borderRadius: 3,
      }}
    >
      <Typography
        variant="h5"
        fontWeight="bold"
      >
        {title}
      </Typography>

      <Typography
        className="cuboid-secondary"
        sx={{ mt: 1 }}
      >
        {children}
      </Typography>
    </Card>
  );
}
/* =========================================================
   FINANCIAL ANALYSIS
   CURRENT MONTH INCOMING MONEY
========================================================= */

function PaymentsPage({ members }) {
  const records = [...members].sort((a,b) => String(b.paymentDate || "").localeCompare(String(a.paymentDate || "")));
  return (
    <Box>
      <Typography variant="h5" fontWeight="bold">Payments</Typography>
      <Typography color="text.secondary" sx={{mt:.5,mb:3}}>All member payment records, including UTR / transaction IDs.</Typography>
      <Card sx={{borderRadius:3}}>
        <CardContent>
          {records.length === 0 ? (
            <Typography color="text.secondary">No payment records yet.</Typography>
          ) : records.map((member) => (
            <Box key={member.id} sx={{p:2,mb:1.2,border:"1px solid #e2e8f0",borderRadius:2.5}}>
              <Stack direction={{xs:"column",md:"row"}} spacing={2} justifyContent="space-between">
                <Box>
                  <Typography fontWeight={900}>{member.name} · Member {member.id}</Typography>
                  <Typography variant="body2" color="text.secondary">Plan: {member.plan} · Date: {member.paymentDate || "—"}</Typography>
                  <Typography variant="body2" color="text.secondary">Method: {member.paymentMethod || "—"} · UTR: {member.transactionId || "—"}</Typography>
                </Box>
                <Box sx={{textAlign:{xs:"left",md:"right"}}}>
                  <Typography fontWeight={950}>₹{Number(member.feeReceived || member.planFee || 0).toLocaleString("en-IN")}</Typography>
                  <Chip size="small" label={member.paymentStatus || "Pending"} color={member.paymentStatus === "Paid" ? "success" : "warning"} sx={{mt:.5}}/>
                </Box>
              </Stack>
            </Box>
          ))}
        </CardContent>
      </Card>
    </Box>
  );
}

function FinancialAnalysis({ members }) {
  const now = new Date();

  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  const monthName = now.toLocaleString(
    "en-IN",
    {
      month: "long",
    }
  );

  const monthlyPayments = members.filter(
    (member) => {
      if (!member.paymentDate) {
        return false;
      }

      const paymentDate = new Date(
        `${member.paymentDate}T00:00:00`
      );

      return (
        paymentDate.getMonth() ===
          currentMonth &&
        paymentDate.getFullYear() ===
          currentYear
      );
    }
  );

  const monthlyIncoming =
    monthlyPayments.reduce(
      (total, member) => {
        return (
          total +
          (Number(
            member.feeReceived
          ) || 0)
        );
      },
      0
    );

  return (
    <Box>
      <Typography
        variant="h5"
        fontWeight="bold"
      >
        Financial Analysis
      </Typography>

      <Typography
        color="text.secondary"
        sx={{
          mt: 0.5,
          mb: 3,
        }}
      >
        Incoming money for{" "}
        {monthName} {currentYear}
      </Typography>

      <Grid
        container
        spacing={3}
      >

        {/* TOTAL INCOMING */}

        <Grid
          item
          xs={12}
          md={6}
        >
          <Card
            sx={{
              borderRadius: 3,
            }}
          >
            <CardContent>
              <Box
                sx={{
                  display: "flex",
                  justifyContent:
                    "space-between",
                  alignItems:
                    "center",
                }}
              >
                <Box>
                  <Typography
                    color="text.secondary"
                    variant="body2"
                  >
                    Monthly Incoming Money
                  </Typography>

                  <Typography
                    variant="h3"
                    fontWeight="bold"
                    sx={{
                      mt: 1,
                    }}
                  >
                    ₹
                    {monthlyIncoming.toLocaleString(
                      "en-IN"
                    )}
                  </Typography>

                  <Typography
                    color="text.secondary"
                    sx={{
                      mt: 1,
                    }}
                  >
                    {monthName}{" "}
                    {currentYear}
                  </Typography>
                </Box>

                <Avatar
                  sx={{
                    width: 60,
                    height: 60,
                    bgcolor:
                      "#e8f5e9",
                    color:
                      "#2e7d32",
                  }}
                >
                  <AccountBalanceWallet />
                </Avatar>
              </Box>
            </CardContent>
          </Card>
        </Grid>

        {/* PAYMENT COUNT */}

        <Grid
          item
          xs={12}
          md={6}
        >
          <Card
            sx={{
              borderRadius: 3,
            }}
          >
            <CardContent>
              <Box
                sx={{
                  display: "flex",
                  justifyContent:
                    "space-between",
                  alignItems:
                    "center",
                }}
              >
                <Box>
                  <Typography
                    color="text.secondary"
                    variant="body2"
                  >
                    Payments Received
                  </Typography>

                  <Typography
                    variant="h3"
                    fontWeight="bold"
                    sx={{
                      mt: 1,
                    }}
                  >
                    {
                      monthlyPayments.length
                    }
                  </Typography>

                  <Typography
                    color="text.secondary"
                    sx={{
                      mt: 1,
                    }}
                  >
                    Payments this month
                  </Typography>
                </Box>

                <Avatar
                  sx={{
                    width: 60,
                    height: 60,
                    bgcolor:
                      "#e3f2fd",
                    color:
                      "#1976d2",
                  }}
                >
                  <Payments />
                </Avatar>
              </Box>
            </CardContent>
          </Card>
        </Grid>

      </Grid>

      {/* PAYMENT LIST */}

      <Card
        sx={{
          mt: 4,
          borderRadius: 3,
        }}
      >
        <CardContent>

          <Typography
            variant="h6"
            fontWeight="600"
            sx={{
              mb: 3,
            }}
          >
            {monthName}{" "}
            {currentYear} — Incoming Payments
          </Typography>

          {monthlyPayments.length === 0 ? (
            <Box
              sx={{
                textAlign: "center",
                py: 6,
              }}
            >
              <Typography
                color="text.secondary"
              >
                No incoming payments
                recorded this month.
              </Typography>
            </Box>
          ) : (
            <>
              {/* TABLE HEADER */}

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns:
                    "120px 1fr 140px 140px 120px",
                  gap: 2,
                  px: 2,
                  pb: 1,
                  color:
                    "text.secondary",
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                <span>Member ID</span>
                <span>Member</span>
                <span>Payment Date</span>
                <span>Method</span>
                <span>Amount</span>
              </Box>

              {/* PAYMENTS */}

              {monthlyPayments.map(
                (member) => (
                  <Box
                    key={member.id}
                    sx={{
                      display: "grid",
                      gridTemplateColumns:
                        "120px 1fr 140px 140px 120px",
                      alignItems:
                        "center",
                      p: 2,
                      borderTop:
                        "1px solid #eee",
                      gap: 2,
                    }}
                  >
                    <Typography
                      fontWeight="600"
                    >
                      {member.id}
                    </Typography>

                    <Box>
                      <Typography>
                        {member.name}
                      </Typography>

                      <Typography
                        variant="caption"
                        color="text.secondary"
                      >
                        {member.phone}
                      </Typography>
                    </Box>

                    <Typography>
                      {
                        member.paymentDate
                      }
                    </Typography>

                    <Chip
                      label={
                        member.paymentMethod ||
                        "N/A"
                      }
                      size="small"
                    />

                    <Typography
                      fontWeight="bold"
                    >
                      ₹
                      {(
                        Number(
                          member.feeReceived
                        ) || 0
                      ).toLocaleString(
                        "en-IN"
                      )}
                    </Typography>
                  </Box>
                )
              )}

              {/* TOTAL */}

              <Box
                sx={{
                  display: "flex",
                  justifyContent:
                    "flex-end",
                  mt: 3,
                  pt: 2,
                  borderTop:
                    "2px solid #ddd",
                }}
              >
                <Typography
                  variant="h6"
                  fontWeight="bold"
                >
                  Total Incoming: ₹
                  {monthlyIncoming.toLocaleString(
                    "en-IN"
                  )}
                </Typography>
              </Box>
            </>
          )}

        </CardContent>
      </Card>
    </Box>
  );
}
function RegistrationApprovals({
  requests,
  onApprove,
  onReject,
}) {
  return (
    <Box>
      <Typography
        variant="h5"
        fontWeight="bold"
        sx={{ mb: 1 }}
      >
        Registration Approvals
      </Typography>

      <Typography
        color="text.secondary"
        sx={{ mb: 3 }}
      >
        Review pending member registrations.
      </Typography>

      <Card
        sx={{
          borderRadius: 3,
        }}
      >
        <CardContent>
          {requests.length === 0 ? (
            <Box
              sx={{
                textAlign: "center",
                py: 6,
              }}
            >
              <CheckCircle
                sx={{
                  fontSize: 50,
                  color: "success.main",
                }}
              />

              <Typography
                variant="h6"
                sx={{ mt: 1 }}
              >
                No pending registrations
              </Typography>

              <Typography color="text.secondary">
                There are no registration requests
                waiting for approval.
              </Typography>
            </Box>
          ) : (
            <>
              {requests.map((request) => (
                <Card
                  key={request.id}
                  variant="outlined"
                  sx={{
                    mb: 2,
                    borderRadius: 2,
                  }}
                >
                  <CardContent>
                    <Box
                      sx={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 2,
                        flexWrap: "wrap",
                      }}
                    >
                      <Box>
                        <Typography
                          variant="h6"
                          fontWeight="bold"
                        >
                          {request.name}
                        </Typography>

                        <Typography color="text.secondary">
                          Phone: {request.phone}
                        </Typography>

                        {request.plan && (
                          <Typography color="text.secondary">
                            Plan: {request.plan}
                          </Typography>
                        )}

                        {request.joiningDate && (
                          <Typography color="text.secondary">
                            Joining Date:{" "}
                            {request.joiningDate}
                          </Typography>
                        )}
                      </Box>

                      <Box sx={{mt:1}}>
                        <Typography color="text.secondary">Request ID: {request.requestId || "—"}</Typography>
                        <Typography color="text.secondary" sx={{fontWeight:800}}>Plan: {request.plan || "—"}</Typography>
                      </Box>

                      <Chip
                        label="Pending"
                        color="warning"
                      />
                    </Box>

                    <Box
                      sx={{
                        display: "flex",
                        gap: 1,
                        mt: 3,
                      }}
                    >
                      <Button
                        variant="contained"
                        color="success"
                        startIcon={<ThumbUp />}
                        onClick={() =>
                          onApprove(request)
                        }
                      >
                        Approve
                      </Button>

                      <Button
                        variant="outlined"
                        color="error"
                        startIcon={<ThumbDown />}
                        onClick={() =>
                          onReject(request)
                        }
                      >
                        Reject
                      </Button>
                    </Box>
                  </CardContent>
                </Card>
              ))}
            </>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

export default App;