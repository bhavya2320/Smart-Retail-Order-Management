
"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";

const initialCustomers = [];

export default function RepeatOrdersPage() {
  const [customers, setCustomers] = useState(initialCustomers);
  const [filter, setFilter] = useState("All");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      apiRequest("/repeat-orders")
        .then((payload) => {
          setError("");
          setCustomers((payload.data || []).map((template) => ({
            id: template._id,
            name: template.customerName || "Walk-in customer",
            product: template.items?.map((item) => item.name).join(", ") || "No items",
            orders: template.items?.length || 0,
            lastOrder: "Template",
            nextOrder: template.nextRunAt ? new Date(template.nextRunAt).toLocaleDateString("en-IN") : "Not scheduled",
            quantity: template.items?.reduce((sum, item) => sum + item.quantity, 0) || 0,
            status: template.enabled ? "Upcoming" : "Disabled"
          })));
        })
        .catch((requestError) => setError(requestError.message));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const dueSoon = customers.filter(
    (c) => c.status === "Due Soon" || c.status === "Due Today"
  );

  async function createRepeatOrder(id) {
    const customer = customers.find((c) => c.id === id);
    if (!customer) return;
    try {
      await apiRequest(`/repeat-orders/${id}/create-order`, { method: "POST", body: "{}" });
      setMessage(`Repeat order created successfully for ${customer.name}!`);
      setError("");
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  const filteredCustomers = customers.filter((c) => {
    if (filter === "Due Soon") {
      return c.status === "Due Soon" || c.status === "Due Today";
    }

    if (filter === "Upcoming") return c.status === "Upcoming";

    if (filter === "Order Created") return c.status === "Order Created";

    return true;
  });

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Repeat Order Automation</h1>
          <p style={styles.subtitle}>
            Identify regular customers and manage repeat purchase opportunities.
          </p>
        </div>

        <span style={styles.tag}>● Automation Dashboard</span>
      </header>

      <section style={styles.cards}>
        <div style={styles.card}>
          <p style={styles.label}>Total Customers</p>
          <h2>{customers.length}</h2>
          <span style={styles.blue}>Customers tracked</span>
        </div>

        <div style={styles.card}>
          <p style={styles.label}>Repeat Orders</p>
          <h2>
            {customers.reduce((sum, c) => sum + c.orders, 0)}
          </h2>
          <span style={styles.green}>Previous orders</span>
        </div>

        <div style={styles.card}>
          <p style={styles.label}>Due for Reorder</p>
          <h2 style={{ color: "#d97706" }}>{dueSoon.length}</h2>
          <span style={styles.orange}>Needs attention</span>
        </div>

        <div style={styles.card}>
          <p style={styles.label}>Orders Created</p>
          <h2>
            {customers.filter((c) => c.status === "Order Created").length}
          </h2>
          <span style={styles.green}>Created in this session</span>
        </div>
      </section>

      {message && (
        <div style={styles.successMessage}>
          ✓ {message}
          <button
            onClick={() => setMessage("")}
            style={styles.closeButton}
          >
            ×
          </button>
        </div>
      )}
      {error && (
        <div style={styles.successMessage}>
          {error}
          <button onClick={() => setError("")} style={styles.closeButton}>×</button>
        </div>
      )}

      <section style={styles.section}>
        <div style={styles.tableHeader}>
          <div>
            <h2 style={styles.sectionTitle}>Customer Repeat Orders</h2>
            <p style={styles.subtitle}>
              Review purchase patterns and create repeat orders.
            </p>
          </div>

          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={styles.select}
          >
            <option>All</option>
            <option>Due Soon</option>
            <option>Upcoming</option>
            <option>Order Created</option>
          </select>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Customer</th>
                <th style={styles.th}>Product</th>
                <th style={styles.th}>Total Orders</th>
                <th style={styles.th}>Last Order</th>
                <th style={styles.th}>Next Predicted Order</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Action</th>
              </tr>
            </thead>

            <tbody>
              {filteredCustomers.map((customer) => (
                <tr key={customer.id}>
                  <td style={styles.td}>
                    <strong>{customer.name}</strong>
                  </td>

                  <td style={styles.td}>{customer.product}</td>

                  <td style={styles.td}>{customer.orders}</td>

                  <td style={styles.td}>{customer.lastOrder}</td>

                  <td style={styles.td}>{customer.nextOrder}</td>

                  <td style={styles.td}>
                    <span
                      style={
                        customer.status === "Order Created"
                          ? styles.createdStatus
                          : customer.status === "Upcoming"
                          ? styles.upcomingStatus
                          : styles.dueStatus
                      }
                    >
                      {customer.status}
                    </span>
                  </td>

                  <td style={styles.td}>
                    <button
                      style={styles.orderButton}
                      onClick={() => createRepeatOrder(customer.id)}
                      disabled={customer.status === "Order Created"}
                    >
                      {customer.status === "Order Created"
                        ? "Created"
                        : "Create Order"}
                    </button>
                  </td>
                </tr>
              ))}

              {filteredCustomers.length === 0 && (
                <tr>
                  <td colSpan="7" style={styles.empty}>
                    No customers found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section style={styles.infoBox}>
        <h2 style={styles.sectionTitle}>How Repeat Order Automation Works</h2>

        <div style={styles.steps}>
          <div>
            <span style={styles.stepNumber}>01</span>
            <h3>Track Purchases</h3>
            <p>Monitor customers&apos; previous order history.</p>
          </div>

          <div>
            <span style={styles.stepNumber}>02</span>
            <h3>Predict Reorders</h3>
            <p>Identify customers who may need products again.</p>
          </div>

          <div>
            <span style={styles.stepNumber}>03</span>
            <h3>Create Orders</h3>
            <p>Use repeat order suggestions to initiate a new order.</p>
          </div>
        </div>
      </section>

      <p style={styles.note}>
        Repeat-order templates are loaded from the backend. AI-based predictions
        are not currently enabled; reorder timing remains cadence-based.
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

  tag: {
    background: "#e0f2fe",
    color: "#0369a1",
    padding: "10px 14px",
    borderRadius: "20px",
    fontSize: "13px",
  },

  cards: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: "18px",
    marginTop: "30px",
  },

  card: {
    background: "white",
    padding: "23px",
    borderRadius: "12px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#e8ecf3",
  },

  label: {
    color: "#7b8498",
    margin: "0 0 12px",
  },

  blue: { color: "#2563eb", fontSize: "13px" },
  green: { color: "#059669", fontSize: "13px" },
  orange: { color: "#d97706", fontSize: "13px" },

  section: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    marginTop: "30px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#e8ecf3",
  },

  tableHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "15px",
  },

  sectionTitle: {
    fontSize: "20px",
    margin: "0 0 10px",
  },

  select: {
    padding: "10px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#dce2ed",
    borderRadius: "8px",
    background: "white",
  },

  table: {
    width: "100%",
    borderCollapse: "collapse",
    marginTop: "20px",
  },

  th: {
    textAlign: "left",
    padding: "14px",
    background: "#f5f7fb",
    color: "#657087",
    fontSize: "13px",
    whiteSpace: "nowrap",
  },

  td: {
    padding: "15px 14px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "#edf0f5",
    fontSize: "13px",
    whiteSpace: "nowrap",
  },

  dueStatus: {
    background: "#fef3c7",
    color: "#92400e",
    padding: "6px 9px",
    borderRadius: "20px",
    fontSize: "12px",
  },

  upcomingStatus: {
    background: "#dbeafe",
    color: "#1d4ed8",
    padding: "6px 9px",
    borderRadius: "20px",
    fontSize: "12px",
  },

  createdStatus: {
    background: "#dcfce7",
    color: "#166534",
    padding: "6px 9px",
    borderRadius: "20px",
    fontSize: "12px",
  },

  orderButton: {
    background: "#2563eb",
    color: "white",
    border: "none",
    borderRadius: "7px",
    padding: "9px 12px",
    cursor: "pointer",
  },

  empty: {
    padding: "25px",
    textAlign: "center",
    color: "#7b8498",
  },

  successMessage: {
    background: "#dcfce7",
    color: "#166534",
    padding: "15px",
    borderRadius: "9px",
    marginTop: "22px",
    display: "flex",
    justifyContent: "space-between",
  },

  closeButton: {
    background: "transparent",
    border: "none",
    color: "#166534",
    fontSize: "20px",
    cursor: "pointer",
  },

  infoBox: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    marginTop: "28px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#e8ecf3",
  },

  steps: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: "25px",
    marginTop: "20px",
  },

  stepNumber: {
    color: "#2563eb",
    fontWeight: "700",
    fontSize: "14px",
  },

  note: {
    color: "#7b8498",
    fontSize: "13px",
    marginTop: "20px",
  },
};
