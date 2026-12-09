"use client";

import { useCallback, useEffect, useState } from "react";
import AgentPortal from "../components/AgentPortal";
import CustomerPortal from "../components/CustomerPortal";
import TelemetryDrawer from "../components/TelemetryDrawer";
import { TEST_PERSONAS, apiRequest, getBrandForOrg } from "../lib/api";

export default function HomePage() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [health, setHealth] = useState("checking...");
  const [email, setEmail] = useState("charlie@customer.com");
  const [password, setPassword] = useState("Password123!");
  const [authError, setAuthError] = useState("");
  const [traces, setTraces] = useState([]);
  const [sseEvents, setSseEvents] = useState([]);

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
      setUser(me);
      setAuthError("");
    } catch (err) {
      setUser(null);
      setToken("");
      localStorage.removeItem("support_ai_token");
      setAuthError(`${err.code}: ${err.message}`);
    }
  }

  useEffect(() => {
    checkHealth();
    const saved = localStorage.getItem("support_ai_token");
    if (saved) {
      setToken(saved);
      loadMe(saved);
    }
  }, []);

  async function loginWith(targetEmail, targetPassword) {
    setAuthError("");
    try {
      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: { email: targetEmail, password: targetPassword },
        onTrace: addTrace,
      });
      localStorage.setItem("support_ai_token", res.access_token);
      setToken(res.access_token);
      await loadMe(res.access_token);
    } catch (err) {
      setAuthError(`${err.code}: ${err.message}`);
    }
  }

  function logout() {
    localStorage.removeItem("support_ai_token");
    setToken("");
    setUser(null);
  }

  const brand = getBrandForOrg(user?.org_id);
  const isCustomer = Boolean(user?.customer_id);

  return (
    <div className="shell">
      <header className="topbar" style={{ borderBottom: `3px solid ${brand.accent}` }}>
        <div className="brand-block">
          <div className="brand-mark" style={{ background: brand.accent }}>
            {brand.name[0]}
          </div>
          <div>
            <div className="brand-title">
              {brand.name} <span className="pill-dark">{brand.badge}</span>
            </div>
            <div className="brand-sub">
              {brand.tagline} · Backend: <strong>{health}</strong>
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
        {!user ? (
          <section className="login-card">
            <h2>Sign in to Lucidiya Cloud Support</h2>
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
              <button type="submit" className="btn btn-primary">
                Sign In
              </button>
            </form>
            {authError && <div className="alert-error">{authError}</div>}
          </section>
        ) : isCustomer ? (
          <CustomerPortal
            token={token}
            user={user}
            brand={brand}
            onTrace={addTrace}
            onSseEvent={addSseEvent}
          />
        ) : (
          <AgentPortal
            token={token}
            user={user}
            brand={brand}
            onTrace={addTrace}
            onSseEvent={addSseEvent}
          />
        )}
      </main>

      <TelemetryDrawer
        traces={traces}
        sseEvents={sseEvents}
        onClear={() => {
          setTraces([]);
          setSseEvents([]);
        }}
      />
    </div>
  );
}
