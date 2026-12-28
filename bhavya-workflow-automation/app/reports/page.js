
"use client";

import { useState } from "react";

const reportData = {
  Daily: [
    { date: "26 Dec 2026", type: "Daily Sales Report", orders: 42, revenue: 28500 },
    { date: "25 Dec 2026", type: "Daily Sales Report", orders: 38, revenue: 24300 },
    { date: "24 Dec 2026", type: "Daily Sales Report", orders: 51, revenue: 32100 },
  ],
  Weekly: [
    { date: "20–26 Dec 2026", type: "Weekly Sales Report", orders: 256, revenue: 165000 },
    { date: "13–19 Dec 2026", type: "Weekly Sales Report", orders: 231, revenue: 148500 },
    { date: "6–12 Dec 2026", type: "Weekly Sales Report", orders: 218, revenue: 139000 },
  ],
  Monthly: [
    { date: "December 2026", type: "Monthly Sales Report", orders: 1050, revenue: 685000 },
    { date: "November 2026", type: "Monthly Sales Report", orders: 920, revenue: 592000 },
    { date: "October 2026", type: "Monthly Sales Report", orders: 870, revenue: 548000 },
  ],
};

export default function ReportsPage() {
  const [period, setPeriod] = useState("Daily");

  const reports = reportData[period];

  const totalOrders = reports.reduce((sum, r) => sum + r.orders, 0);
  const totalRevenue = reports.reduce((sum, r) => sum + r.revenue, 0);

  function downloadCSV() {
    const headings = ["Date", "Report Type", "Orders", "Revenue"];

    const rows = reports.map((r) => [
      r.date,
      r.type,
      r.orders,
      r.revenue,
    ]);

    const csv = [headings, ...rows]
      .map((row) => row.join(","))
      .join("\n");

    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${period.toLowerCase()}-sales-report.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Automated Reports</h1>
          <p style={styles.subtitle}>
            Generate and download your retail business reports.
          </p>
        </div>

        <button
          style={styles.downloadButton}
          onClick={downloadCSV}
        >
          ↓ Download CSV
        </button>
      </header>

      <div style={styles.filters}>
        {["Daily", "Weekly", "Monthly"].map((item) => (
          <button
            key={item}
            onClick={() => setPeriod(item)}
            style={{
              ...styles.filterButton,
              ...(period === item ? styles.activeFilter : {}),
            }}
          >
            {item}
          </button>
        ))}
      </div>

      <section style={styles.cards}>
        <div style={styles.card}>
          <p style={styles.cardLabel}>Total Revenue</p>
          <h2>₹{totalRevenue.toLocaleString("en-IN")}</h2>
          <span style={styles.green}>
            {period} report total
          </span>
        </div>

        <div style={styles.card}>
          <p style={styles.cardLabel}>Total Orders</p>
          <h2>{totalOrders.toLocaleString("en-IN")}</h2>
          <span style={styles.green}>
            {period} report total
          </span>
        </div>

        <div style={styles.card}>
          <p style={styles.cardLabel}>Reports Generated</p>
          <h2>{reports.length}</h2>
          <span style={styles.green}>
            {period} reports available
          </span>
        </div>
      </section>

      <section style={styles.section}>
        <h2 style={styles.sectionTitle}>
          {period} Report History
        </h2>

        <p style={styles.subtitle}>
          Showing {period.toLowerCase()} sample sales records.
        </p>

        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Date / Period</th>
                <th style={styles.th}>Report Type</th>
                <th style={styles.th}>Orders</th>
                <th style={styles.th}>Revenue</th>
                <th style={styles.th}>Status</th>
              </tr>
            </thead>

            <tbody>
              {reports.map((report, index) => (
                <tr key={index}>
                  <td style={styles.td}>{report.date}</td>
                  <td style={styles.td}>{report.type}</td>
                  <td style={styles.td}>
                    {report.orders.toLocaleString("en-IN")}
                  </td>
                  <td style={styles.td}>
                    ₹{report.revenue.toLocaleString("en-IN")}
                  </td>
                  <td style={styles.td}>
                    <span style={styles.status}>
                      Generated
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p style={styles.note}>
        Note: All figures are sample demonstration data.
        Live reports will be connected to the backend and MongoDB later.
      </p>
    </main>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#f5f7fb",
    padding: "40px",
    color: "#172033",
    fontFamily: "Arial, sans-serif",
  },

  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "16px",
  },

  title: {
    fontSize: "30px",
    fontWeight: "700",
    margin: 0,
  },

  subtitle: {
    color: "#7b8498",
    marginTop: "8px",
  },

  downloadButton: {
    background: "#2563eb",
    color: "white",
    borderWidth: "0px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "8px",
    padding: "13px 20px",
    cursor: "pointer",
    fontWeight: "600",
  },

  filters: {
    display: "flex",
    gap: "10px",
    margin: "30px 0",
  },

  filterButton: {
    padding: "10px 22px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#dce2ed",
    borderRadius: "8px",
    background: "white",
    color: "#172033",
    cursor: "pointer",
  },

  activeFilter: {
    background: "#2563eb",
    color: "white",
    borderColor: "#2563eb",
  },

  cards: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: "20px",
  },

  card: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#e8ecf3",
  },

  cardLabel: {
    color: "#7b8498",
    margin: "0 0 12px",
  },

  green: {
    color: "#15966b",
    fontSize: "13px",
  },

  section: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    marginTop: "30px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#e8ecf3",
  },

  sectionTitle: {
    fontSize: "20px",
    margin: "0 0 8px",
  },

  table: {
    width: "100%",
    borderCollapse: "collapse",
    marginTop: "20px",
  },

  th: {
    textAlign: "left",
    padding: "15px",
    background: "#f5f7fb",
    color: "#657087",
    fontSize: "13px",
  },

  td: {
    padding: "16px 15px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "#edf0f5",
    fontSize: "14px",
  },

  status: {
    background: "#dcfce7",
    color: "#15803d",
    padding: "6px 10px",
    borderRadius: "20px",
    fontSize: "12px",
  },

  note: {
    color: "#7b8498",
    fontSize: "13px",
    marginTop: "20px",
  },
};
