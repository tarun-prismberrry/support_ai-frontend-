"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AgentPortal from "../components/AgentPortal";
import CustomerPortal from "../components/CustomerPortal";
import TelemetryDrawer from "../components/TelemetryDrawer";
import { Icon, avatarToneClass, getInitials } from "../components/Icons";
import { TEST_PERSONAS, apiRequest, getBrandForOrg, setUnauthorizedHandler } from "../lib/api";
import { formatUserSafeError, hasOrgSettingsWritePermission } from "../lib/supportHelpers";

export default function HomePage() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [health, setHealth] = useState("checking...");
  const [email, setEmail] = useState("charlie@customer.com");
  const [password, setPassword] = useState("Password123!");
  const [authError, setAuthError] = useState("");
  const [traces, setTraces] = useState([]);
  const [sseEvents, setSseEvents] = useState([]);
  const [pendingHitls, setPendingHitls] = useState([]);
  const [customerTab, setCustomerTab] = useState("chat");
  const [agentTab, setAgentTab] = useState("inbox");
  const [myAvailable, setMyAvailable] = useState(true);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const handlingUnauthRef = useRef(false);

  const hitlStorageKey = useCallback((me) => {
    if (!me?.org_id) return "";
    const uid = me.user_id || me.id || "";
    return uid ? `support_ai_pending_hitls:${me.org_id}:${uid}` : "";
  }, []);

  const handleUnauthorized = useCallback(() => {
    if (handlingUnauthRef.current) return;
    handlingUnauthRef.current = true;
    localStorage.removeItem("support_ai_token");
    setToken("");
    setUser(null);
    setPendingHitls([]);
    setTraces([]);
    setSseEvents([]);
    setShowRoleModal(false);
    setShowProfileModal(false);
    setAuthError("UNAUTHORIZED (401): Session expired or invalid. Please sign in again.");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  const handleHitlRequired = useCallback(
    (pending) => {
      if (!pending?.invoice_id || !user?.org_id) return;
      const scopedPending = {
        ...pending,
        org_id: user.org_id,
        user_id: user.user_id || user.id || null,
      };
      const storageKey = hitlStorageKey(user);
      setPendingHitls((prev) => {
        const key =
          scopedPending.execution_id ||
          scopedPending.job_id ||
          `${scopedPending.invoice_id}:${scopedPending.amount}`;
        const next = [
          scopedPending,
          ...prev.filter(
            (p) => (p.execution_id || p.job_id || `${p.invoice_id}:${p.amount}`) !== key
          ),
        ].slice(0, 20);
        if (storageKey) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    },
    [hitlStorageKey, user]
  );

  const handleHitlResolved = useCallback(
    (resolvedKey, finalStatus = "resolved") => {
      const storageKey = hitlStorageKey(user);
      setPendingHitls((prev) => {
        const next = prev.map((p) =>
          (p.execution_id || p.job_id || `${p.invoice_id}:${p.amount}`) === resolvedKey
            ? { ...p, status: finalStatus }
            : p
        );
        if (storageKey) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    },
    [hitlStorageKey, user]
  );

  const addTrace = useCallback((entry) => {
    setTraces((prev) => [entry, ...prev].slice(0, 60));
  }, []);

  const addSseEvent = useCallback((evt) => {
    setSseEvents((prev) => [evt, ...prev].slice(0, 80));
  }, []);

  async function checkHealth() {
    try {
      const res = await apiRequest("/api/v1/health/ready", { onTrace: addTrace });
      setHealth(res?.status || "ready");
    } catch {
      setHealth("offline");
    }
  }

  async function loadMe(activeToken) {
    try {
      const me = await apiRequest("/api/v1/auth/me", {
        token: activeToken,
        onTrace: addTrace,
      });
      handlingUnauthRef.current = false;
      setToken(activeToken);
      setUser(me);
      setMyAvailable(me.is_available !== false);
      setAuthError("");
      setCustomerTab("chat");
      setAgentTab("inbox");
      const storageKey = hitlStorageKey(me);
      if (storageKey) {
        try {
          const savedHitls = JSON.parse(localStorage.getItem(storageKey) || "[]");
          setPendingHitls(
            Array.isArray(savedHitls)
              ? savedHitls.filter((h) => !h.org_id || h.org_id === me.org_id)
              : []
          );
        } catch {
          setPendingHitls([]);
        }
      } else {
        setPendingHitls([]);
      }
    } catch (err) {
      setUser(null);
      setToken("");
      setPendingHitls([]);
      localStorage.removeItem("support_ai_token");
      setAuthError(formatUserSafeError(err));
    } finally {
      setAuthLoading(false);
    }
  }

  useEffect(() => {
    checkHealth();
    try {
      localStorage.removeItem("support_ai_pending_hitls");
    } catch {
      // ignore
    }
    const saved = localStorage.getItem("support_ai_token");
    if (saved) {
      loadMe(saved);
    } else {
      setAuthLoading(false);
    }
  }, []);

  async function loginWith(targetEmail, targetPassword) {
    if (submittingAuth) return;
    setSubmittingAuth(true);
    setAuthError("");
    setPendingHitls([]);
    setTraces([]);
    setSseEvents([]);
    setShowRoleModal(false);
    setShowProfileModal(false);
    try {
      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: targetEmail, password: targetPassword },
        onTrace: addTrace,
      });
      handlingUnauthRef.current = false;
      localStorage.setItem("support_ai_token", res.access_token);
      await loadMe(res.access_token);
    } catch (err) {
      setAuthError(formatUserSafeError(err));
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleToggleAvailability() {
    if (!token || togglingAvailability) return;
    setTogglingAvailability(true);
    try {
      const updated = await apiRequest("/api/v1/users/me/availability", {
        method: "PATCH",
        token,
        onTrace: addTrace,
        body: { is_available: !myAvailable },
      });
      setMyAvailable(updated.is_available);
    } catch (err) {
      setAuthError(formatUserSafeError(err));
    } finally {
      setTogglingAvailability(false);
    }
  }

  function logout() {
    localStorage.removeItem("support_ai_token");
    setToken("");
    setUser(null);
    setPendingHitls([]);
    setTraces([]);
    setSseEvents([]);
    setShowRoleModal(false);
    setShowProfileModal(false);
  }

  const brand = getBrandForOrg(user?.org_id);
  const isPrimaryBrand = brand.name === "ਮਿੱਤਰਾਂ ਦਾ Agent";
  const isCustomer = Boolean(user?.customer_id);
  const isAdmin =
    Boolean(user) &&
    (user.permissions.includes("*") || user.permissions.includes("role.manage"));
  const canManageOrgSettings =
    Boolean(user) && (isAdmin || hasOrgSettingsWritePermission(user));

  const navItems = user
    ? isCustomer
      ? [
          { key: "chat", icon: "messages", label: "Chat" },
          { key: "tickets", icon: "ticket", label: "My tickets" },
          { key: "invoices", icon: "receipt", label: "Invoices" },
          { key: "help", icon: "help", label: "Help" },
        ]
      : [
          { key: "inbox", icon: "inbox", label: "Inbox" },
          { key: "tickets", icon: "ticket", label: "Tickets" },
          { key: "billing", icon: "creditCard", label: "Billing" },
          { key: "kb", icon: "bookOpen", label: "Knowledge" },
          ...(canManageOrgSettings
            ? [{ key: "admin", icon: "settings", label: "Settings" }]
            : []),
        ]
    : [];

  const activeNavTab = isCustomer ? customerTab : agentTab;
  const setActiveNavTab = isCustomer ? setCustomerTab : setAgentTab;

  return (
    <div className="app-shell">
      {!user ? (
        <main className="login-page">
          <section className="login-card">
            <img src="/mitran-logo.png" alt="ਮਿੱਤਰਾਂ ਦਾ Agent" className="login-logo" />
            {authLoading ? (
              <p className="muted" style={{ textAlign: "center" }}>
                Restoring session...
              </p>
            ) : (
              <>
                <div style={{ textAlign: "center" }}>
                  <h2>Sign in to your workspace</h2>
                  <p className="quiet sm" style={{ marginTop: 4 }}>
                    Multi-tenant customer support &amp; private AI Copilot
                  </p>
                </div>

                <form
                  className="formstack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    loginWith(email, password);
                  }}
                >
                  <label>
                    Email
                    <input
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      required
                    />
                  </label>
                  <label>
                    Password
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      required
                    />
                  </label>
                  <button type="submit" className="btn primary" disabled={submittingAuth}>
                    {submittingAuth ? "Signing in..." : "Sign in"}
                  </button>
                </form>

                {authError && <div className="alert-error compact">{authError}</div>}

                <div className="persona-grid">
                  <span className="label" style={{ marginBottom: 4 }}>
                    Quick demo accounts
                  </span>
                  {TEST_PERSONAS.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      className="selectrow"
                      style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px" }}
                      disabled={submittingAuth}
                      onClick={() => {
                        setEmail(p.email);
                        setPassword(p.password);
                        loginWith(p.email, p.password);
                      }}
                    >
                      <span className="flex">
                        <span className={`avatar tiny ${avatarToneClass(p.email)}`}>
                          {getInitials(p.label)}
                        </span>
                        <span className="stack" style={{ gap: 0 }}>
                          <strong className="sm">{p.label}</strong>
                          <small>{p.sub}</small>
                        </span>
                      </span>
                      <Icon name="chevronRight" size={15} />
                    </button>
                  ))}
                </div>

                <div style={{ display: "flex", justifyContent: "center" }}>
                  <span className="health-chip">
                    <span className={`health-dot ${health === "ready" ? "ok" : "bad"}`} />
                    Backend: <strong>{health}</strong>
                  </span>
                </div>
              </>
            )}
          </section>
        </main>
      ) : (
        <>
          <header className="bar">
            <div className="brand-link">
              {isPrimaryBrand ? (
                <img src="/mitran-logo.png" alt="ਮਿੱਤਰਾਂ ਦਾ Agent" className="brand-logo-img" />
              ) : (
                <>
                  <span className="brand-org-badge" style={{ background: brand.accent }}>
                    {brand.name[0]}
                  </span>
                  <span className="brand-org-name">{brand.name}</span>
                </>
              )}
            </div>

            <nav className="nav" aria-label="Primary navigation">
              {navItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`navbtn ${activeNavTab === item.key ? "active" : ""}`}
                  onClick={() => setActiveNavTab(item.key)}
                >
                  <Icon name={item.icon} size={17} />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>

            <div className="roles">
              <span className="health-chip">
                <span className={`health-dot ${health === "ready" ? "ok" : "bad"}`} />
                {health}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowRoleModal(true)}
              >
                <Icon name="users" size={15} />
                <span className="desktop">{user.role}</span>
                <Icon name="chevronsUpDown" size={14} />
              </button>
              <button
                type="button"
                className={`profile-btn ${!isCustomer && !myAvailable ? "away" : ""}`}
                aria-label="Account profile"
                title={user.full_name}
                onClick={() => setShowProfileModal(true)}
              >
                <span className={`avatar ${avatarToneClass(user.id || user.email)}`}>
                  {getInitials(user.full_name)}
                </span>
              </button>
            </div>
          </header>

          {isCustomer ? (
            <CustomerPortal
              key={`${user.org_id}:${user.user_id || user.id}`}
              token={token}
              user={user}
              brand={brand}
              onTrace={addTrace}
              onSseEvent={addSseEvent}
              activeTab={customerTab}
              onTabChange={setCustomerTab}
            />
          ) : (
            <AgentPortal
              key={`${user.org_id}:${user.user_id || user.id}`}
              token={token}
              user={user}
              brand={brand}
              onTrace={addTrace}
              onSseEvent={addSseEvent}
              pendingHitls={pendingHitls}
              onHitlRequired={handleHitlRequired}
              onHitlResolved={handleHitlResolved}
              activeTab={agentTab}
              onTabChange={setAgentTab}
              onAvailabilityChange={setMyAvailable}
            />
          )}

          <nav className="botnav" aria-label="Mobile navigation">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`navbtn ${activeNavTab === item.key ? "active" : ""}`}
                onClick={() => setActiveNavTab(item.key)}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          {/* Role Switcher Modal */}
          {showRoleModal && (
            <div
              className="modal-backdrop"
              onClick={(e) => e.target === e.currentTarget && setShowRoleModal(false)}
            >
              <div className="modal-card">
                <div className="apart dhead">
                  <h3>Switch persona</h3>
                  <button
                    type="button"
                    className="ico"
                    aria-label="Close"
                    onClick={() => setShowRoleModal(false)}
                  >
                    <Icon name="x" size={17} />
                  </button>
                </div>
                <div className="dbody flush">
                  {TEST_PERSONAS.map((p) => {
                    const active = user?.email === p.email;
                    return (
                      <button
                        key={p.email}
                        type="button"
                        className={`choice ${active ? "active" : ""}`}
                        style={{ border: 0, borderRadius: 10 }}
                        disabled={submittingAuth}
                        onClick={() => {
                          setEmail(p.email);
                          setPassword(p.password);
                          loginWith(p.email, p.password);
                        }}
                      >
                        <span className={`avatar tiny ${avatarToneClass(p.email)}`}>
                          {getInitials(p.label)}
                        </span>
                        <span className="sp">
                          <strong className="sm" style={{ display: "block" }}>{p.label}</strong>
                          <small>{p.sub} · {p.email}</small>
                        </span>
                        {active && <Icon name="check" size={16} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Profile Modal */}
          {showProfileModal && (
            <div
              className="modal-backdrop"
              onClick={(e) => e.target === e.currentTarget && setShowProfileModal(false)}
            >
              <div className="modal-card">
                <div className="apart dhead">
                  <h3>Account</h3>
                  <button
                    type="button"
                    className="ico"
                    aria-label="Close"
                    onClick={() => setShowProfileModal(false)}
                  >
                    <Icon name="x" size={17} />
                  </button>
                </div>
                <div className="dbody stack" style={{ gap: 14 }}>
                  <div className="flex">
                    <span className={`avatar ${avatarToneClass(user.id || user.email)}`}>
                      {getInitials(user.full_name)}
                    </span>
                    <div>
                      <strong style={{ display: "block" }}>{user.full_name}</strong>
                      <small>{user.email} · {user.role}</small>
                    </div>
                  </div>
                  <div className="muted">
                    Organization: <strong>{brand.name}</strong> ({brand.badge})<br />
                    Backend health: <strong>{health}</strong>
                  </div>
                  {!isCustomer && (
                    <button
                      type="button"
                      className={`btn ${myAvailable ? "primary" : ""}`}
                      disabled={togglingAvailability}
                      onClick={handleToggleAvailability}
                    >
                      <Icon name="circleCheck" size={15} />
                      {myAvailable ? "Available for routing" : "Away (paused)"}
                    </button>
                  )}
                  <div className="flex" style={{ gap: 10 }}>
                    <button
                      type="button"
                      className="btn sp"
                      onClick={() => {
                        setShowProfileModal(false);
                        setShowRoleModal(true);
                      }}
                    >
                      <Icon name="users" size={15} />
                      Switch view
                    </button>
                    <button type="button" className="btn btn-danger sp" onClick={logout}>
                      <Icon name="logout" size={15} />
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <TelemetryDrawer
        traces={traces}
        sseEvents={sseEvents}
        user={user}
        onClear={() => {
          setTraces([]);
          setSseEvents([]);
        }}
      />
    </div>
  );
}
