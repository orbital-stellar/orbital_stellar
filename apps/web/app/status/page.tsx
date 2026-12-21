import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { getSiteStatus, type ServiceState } from "@/lib/siteStatus";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Status",
  description: "Which hosted Orbital services are working, degraded or turned off, and why.",
};

const STATE_DISPLAY: Record<ServiceState, { label: string; color: string }> = {
  ok: { label: "Working", color: "#c3e88d" },
  degraded: { label: "Degraded", color: "var(--accent)" },
  off: { label: "Turned off", color: "var(--muted2)" },
};

export default async function StatusPage() {
  const services = await getSiteStatus();
  const checkedAt = new Date().toISOString();

  return (
    <>
      <Nav />
      <main style={{ padding: "120px 32px" }}>
        <div style={{ maxWidth: "var(--max-width)", margin: "0 auto" }}>
          <h1
            style={{
              fontFamily: "var(--font-heading)",
              fontSize: "clamp(1.75rem, 3vw, 2.5rem)",
              color: "#fff",
              lineHeight: 1.1,
              letterSpacing: "-0.01em",
              marginBottom: "8px",
            }}
          >
            Status
          </h1>
          <p
            style={{
              fontFamily: "var(--font-sans)",
              fontSize: "15px",
              color: "var(--muted2)",
              lineHeight: 1.6,
              marginBottom: "32px",
              maxWidth: "680px",
            }}
          >
            What is expected to work on this site right now. The registry check contacts Soroban
            RPC; the others confirm that the service is configured.
          </p>

          <ul
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              background: "var(--surface)",
              border: "1px solid var(--border)",
            }}
          >
            {services.map((service, i) => {
              const { label, color } = STATE_DISPLAY[service.state];
              return (
                <li
                  key={service.id}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "baseline",
                    justifyContent: "space-between",
                    gap: "4px 16px",
                    padding: "16px",
                    borderTop: i === 0 ? "none" : "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "15px",
                      fontWeight: 600,
                      color: "#fff",
                    }}
                  >
                    {service.name}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "13px", color }}>
                    {label}
                  </span>
                  {service.reason && (
                    <span
                      style={{
                        flexBasis: "100%",
                        minWidth: 0,
                        overflowWrap: "anywhere",
                        fontFamily: "var(--font-sans)",
                        fontSize: "13px",
                        color: "var(--muted2)",
                        lineHeight: 1.6,
                      }}
                    >
                      {service.reason}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          <p
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "13px",
              color: "var(--muted2)",
              marginTop: "16px",
            }}
          >
            Checked at{" "}
            <time dateTime={checkedAt}>{checkedAt.slice(0, 19).replace("T", " ")} UTC</time>
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
