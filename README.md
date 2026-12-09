# ਮਿੱਤਰਾਂ ਦਾ Agent — Customer Chatbot & Support Agent Portal (Next.js)

Multi-tenant B2B Customer Support AI frontend built with **Next.js (App Router)** on top of `agentic-backend` (`CONTRACTS.md` v4.1).

## Views Included
1. **Customer Portal (`End_Customer` — Charlie / Eve):**
   - **ਮਿੱਤਰਾਂ ਦਾ Agent AI Assistant:** Live `POST /api/v1/chat` + `GET /api/v1/chat/{job_id}/stream` (SSE with `Last-Event-ID` reconnect), showing AI thinking steps (`status`, `tool_call`), `hitl_required`, and clickable **Escalated Ticket** cards.
   - **My Tickets:** Track escalated tickets, read `ticket_messages` (including human `support_agent` replies), post follow-ups, and close resolved tickets.
   - **My Invoices & Help Center:** View own invoices and search `public` Knowledge Base articles.
2. **Support Agent & Org Admin Portal (`Support_Agent` Bob / `Org_Admin` Alice, Dave):**
   - **3-Pane Support Desk:** Ticket Queue (`GET /api/v1/tickets`), Customer Dialogue (`ticket_messages`) + Private Staff Notes (`ticket_notes`), and an embedded **AI Agent Copilot** (`POST /api/v1/chat` with `ticket_id`) with one-click draft insertion into the customer reply box.
   - **Billing & HITL Refunds:** Request refunds, trigger `400 REQUIRES_APPROVAL` (> $100), mint Admin HMAC approval tokens (`/approve-refund`), and execute/replay idempotent refunds.
   - **Knowledge Base, Team Roles/Users & Audit Logs:** Search authorized KB tiers (`public`, `internal_staff`, `admin_only`), inspect RBAC roles (`/api/v1/roles`, `/api/v1/permissions`), users (`/api/v1/users`), and compliance audit logs (`/api/v1/audit-logs`).
3. **Live API & SSE Inspector Drawer:**
   - Records every REST request/response (`METHOD`, `path`, `status`, `latency`, error codes) and raw SSE frames (`id: <seq>`, `event`, `data`) in real time.

## Run Locally (Requires Node >= 18)
```bash
export PATH="/home/tarun/.nvm/versions/node/v22.23.3/bin:$PATH"
npm install
npm run dev
```
Open `http://localhost:3000`.
