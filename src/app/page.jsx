"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AgentPortal from "../components/AgentPortal";
import CustomerPortal from "../components/CustomerPortal";
import TelemetryDrawer from "../components/TelemetryDrawer";
import { TEST_PERSONAS, apiRequest, getBrandForOrg, setUnauthorizedHandler } from "../lib/api";
import { formatUserSafeError } from "../lib/supportHelpers";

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
    setAuthError("UNAUTHORIZED (401): Session expired or invalid. Please sign in again.");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  const handleHitlRequired = useCallback((pending) => {
    if (!pending?.invoice_id || !user?.org_id) return;
    const scopedPending = {
      ...pending,
      org_id: user.org_id,
      user_id: user.user_id || user.id || null,
    };
    const storageKey = hitlStorageKey(user);
    setPendingHitls((prev) => {
      const key = scopedPending.execution_id || scopedPending.job_id || `${scopedPending.invoice_id}:${scopedPending.amount}`;
      const next = [
        scopedPending,
        ...prev.filter((p) => (p.execution_id || p.job_id || `${p.invoice_id}:${p.amount}`) !== key),
      ].slice(0, 20);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
  }, [hitlStorageKey, user]);

  const handleHitlResolved = useCallback((resolvedKey, finalStatus = "resolved") => {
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
  }, [hitlStorageKey, user]);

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
      setAuthError("");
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
      // Remove legacy global unscoped key so tenant data cannot leak across persona switches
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

  function logout() {
    localStorage.removeItem("support_ai_token");
    setToken("");
    setUser(null);
    setPendingHitls([]);
    setTraces([]);
    setSseEvents([]);
  }

  const brand = getBrandForOrg(user?.org_id);
  const isPrimaryBrand = brand.name === "ਮਿੱਤਰਾਂ ਦਾ Agent";
  const isCustomer = Boolean(user?.customer_id);

  return (
    <div className="shell">
      <header className="topbar" style={{ borderBottom: `3px solid ${brand.accent}` }}>
        <div className="brand-block">
          {isPrimaryBrand ? (
            <div className="brand-mark-box">
              <img src="/mitran-mark.png" alt="ਮਿੱਤਰਾਂ ਦਾ Agent" className="brand-mark-img" />
            </div>
          ) : (
            <div className="brand-mark" style={{ background: brand.accent }}>
              {brand.name[0]}
            </div>
          )}
          <div>
            <div className="brand-title">
              {brand.name} <span className="pill-dark">{brand.badge}</span>
            </div>
            <div className="brand-sub">
              {brand.tagline} ·{" "}
              <span className="health-badge">
                <span className={`health-dot ${health === "ready" ? "ok" : "bad"}`} />
                Backend: <strong>{health}</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="persona-switcher">
          {TEST_PERSONAS.map((p) => (
            <button
              key={p.email}
              type="button"
              className={`persona-btn ${user?.email === p.email ? "active" : ""}`}
              onClick={() => {
                setEmail(p.email);
                setPassword(p.password);
                loginWith(p.email, p.password);
              }}
            >
              <strong>{p.label}</strong>
              <span>{p.sub}</span>
            </button>
          ))}
          {token && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
              Sign Out
            </button>
          )}
        </div>
      </header>

      <main className="main-area">
        {authLoading ? (
          <section className="login-card">
            <p className="muted">Restoring session...</p>
          </section>
        ) : !user ? (
          <section className="login-card">
            <img src="/mitran-logo.png" alt="ਮਿੱਤਰਾਂ ਦਾ Agent" className="login-brand-logo" />
            <h2 style={{ textAlign: "center" }}>Welcome Back</h2>
            <p className="muted">
              Pick a seeded persona above (1-click switch between Customer Chatbot &amp; Support
              Agent Desk) or sign in with credentials below:
            </p>
            <form
              className="stack-form"
              onSubmit={(e) => {
                e.preventDefault();
                loginWith(email, password);
              }}
            >
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                required
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
              />
              <button type="submit" className="btn btn-primary" disabled={submittingAuth}>
                {submittingAuth ? "Signing In..." : "Sign In"}
              </button>
            </form>
            {authError && <div className="alert-error">{authError}</div>}
          </section>
        ) : isCustomer ? (
          <CustomerPortal
            key={`${user.org_id}:${user.user_id || user.id}`}
            token={token}
            user={user}
            brand={brand}
            onTrace={addTrace}
            onSseEvent={addSseEvent}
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
          />
        )}
      </main>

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
