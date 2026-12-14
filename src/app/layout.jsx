import "./globals.css";

export const metadata = {
  title: "ਮਿੱਤਰਾਂ ਦਾ Agent — B2B Customer Support AI & Agent Desk",
  description: "Multi-tenant Customer Chatbot, Support Agent Desk, and HITL Billing Workbench",
  icons: {
    icon: "/mitran-mark.png",
    apple: "/mitran-mark.png",
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
