
"use client";

import { useEffect, useState } from "react";
import { apiRequest, getAccessToken } from "../../lib/api";

export default function LowStockPage() {
  const [products, setProducts] = useState([]);
  const [filter, setFilter] = useState("All");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function loadProducts() {
    setLoading(true);
    setError("");
    try {
      const payload = await apiRequest("/products/inventory/low-stock");
      setProducts(payload.data.map((product) => ({
        id: String(product._id),
        name: product.name,
        category: product.category || "General",
        stock: product.stock - product.reserved,
        minimum: product.lowStockThreshold
      })));
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadProducts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const lowStock = products.filter(
    (p) => p.stock > 0 && p.stock <= p.minimum
  );

  const outOfStock = products.filter((p) => p.stock === 0);

  const filteredProducts = products.filter((p) => {
    if (filter === "Low Stock") return p.stock > 0 && p.stock <= p.minimum;
    if (filter === "Out of Stock") return p.stock === 0;
    if (filter === "In Stock") return p.stock > p.minimum;
    return true;
  });

  async function restockProduct(id) {
    try {
      const token = getAccessToken();
      if (!token) throw new Error("Sign in with an authorized account to restock.");
      await apiRequest(`/products/${id}/adjust-stock`, {
        method: "POST",
        body: JSON.stringify({ quantity: 10, reason: "Low-stock restock" })
      });
      await loadProducts();
    } catch (restockError) {
      setError(restockError.message);
    }
  }

  function getStatus(product) {
    if (product.stock === 0) return "Out of Stock";
    if (product.stock <= product.minimum) return "Low Stock";
    return "In Stock";
  }

  function getStatusStyle(product) {
    if (product.stock === 0) return styles.outStatus;
    if (product.stock <= product.minimum) return styles.lowStatus;
    return styles.goodStatus;
  }

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Low Stock Alerts</h1>
          <p style={styles.subtitle}>
            Monitor inventory levels and identify products that need restocking.
          </p>
        </div>
        <span style={styles.liveTag}>● Inventory Monitor</span>
      </header>

      {error && (
        <div style={styles.alertBox}>
          <strong>Unable to update inventory:</strong> {error}
        </div>
      )}
      {loading && <p style={styles.subtitle}>Loading inventory...</p>}

      <section style={styles.cards}>
        <div style={styles.card}>
          <p style={styles.cardLabel}>Total Products</p>
          <h2>{products.length}</h2>
          <span style={styles.blueText}>Products tracked</span>
        </div>

        <div style={styles.card}>
          <p style={styles.cardLabel}>Low Stock Items</p>
          <h2 style={{ color: "#d97706" }}>{lowStock.length}</h2>
          <span style={styles.orangeText}>Need attention</span>
        </div>

        <div style={styles.card}>
          <p style={styles.cardLabel}>Out of Stock</p>
          <h2 style={{ color: "#dc2626" }}>{outOfStock.length}</h2>
          <span style={styles.redText}>Unavailable products</span>
        </div>

        <div style={styles.card}>
          <p style={styles.cardLabel}>Healthy Stock</p>
          <h2 style={{ color: "#059669" }}>
            {products.filter((p) => p.stock > p.minimum).length}
          </h2>
          <span style={styles.greenText}>Sufficient quantity</span>
        </div>
      </section>

      <section style={styles.alertBox}>
        <h2 style={styles.sectionTitle}>Inventory Alerts</h2>
        {outOfStock.length === 0 && lowStock.length === 0 ? (
          <p>All products have sufficient stock.</p>
        ) : (
          <>
            {outOfStock.map((p) => (
              <div key={p.id} style={styles.alertItem}>
                <span>🔴 {p.name} is out of stock.</span>
                <strong>Restock immediately</strong>
              </div>
            ))}
            {lowStock.map((p) => (
              <div key={p.id} style={styles.alertItem}>
                <span>🟠 {p.name} has only {p.stock} units remaining.</span>
                <strong>Low stock warning</strong>
              </div>
            ))}
          </>
        )}
      </section>

      <section style={styles.section}>
        <div style={styles.tableHeader}>
          <div>
            <h2 style={styles.sectionTitle}>Product Inventory</h2>
            <p style={styles.subtitle}>View and manage product stock levels.</p>
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={styles.select}
          >
            <option>All</option>
            <option>Low Stock</option>
            <option>Out of Stock</option>
            <option>In Stock</option>
          </select>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Product ID</th>
                <th style={styles.th}>Product Name</th>
                <th style={styles.th}>Category</th>
                <th style={styles.th}>Available Stock</th>
                <th style={styles.th}>Minimum Stock</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((p) => (
                <tr key={p.id}>
                  <td style={styles.td}>{p.id}</td>
                  <td style={styles.td}>{p.name}</td>
                  <td style={styles.td}>{p.category}</td>
                  <td style={styles.td}>{p.stock} units</td>
                  <td style={styles.td}>{p.minimum} units</td>
                  <td style={styles.td}>
                    <span style={getStatusStyle(p)}>{getStatus(p)}</span>
                  </td>
                  <td style={styles.td}>
                    <button
                      style={styles.restockButton}
                      onClick={() => restockProduct(p.id)}
                    >
                      + Add 10
                    </button>
                  </td>
                </tr>
              ))}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan="7" style={styles.empty}>
                    No products found in this category.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p style={styles.note}>
        Inventory is loaded from MongoDB through the authenticated backend API.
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
  title: { fontSize: "30px", fontWeight: "700", margin: 0 },
  subtitle: { color: "#7b8498", marginTop: "8px" },
  liveTag: {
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
    padding: "22px",
    borderRadius: "12px",
    border: "1px solid #e8ecf3",
  },
  cardLabel: { color: "#7b8498", margin: "0 0 12px" },
  blueText: { color: "#2563eb", fontSize: "13px" },
  orangeText: { color: "#d97706", fontSize: "13px" },
  redText: { color: "#dc2626", fontSize: "13px" },
  greenText: { color: "#059669", fontSize: "13px" },
  alertBox: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    marginTop: "28px",
    border: "1px solid #e8ecf3",
  },
  sectionTitle: { fontSize: "20px", margin: "0 0 15px" },
  alertItem: {
    display: "flex",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "10px",
    padding: "13px",
    borderBottom: "1px solid #edf0f5",
    fontSize: "14px",
  },
  section: {
    background: "white",
    padding: "25px",
    borderRadius: "12px",
    marginTop: "28px",
    border: "1px solid #e8ecf3",
  },
  tableHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "15px",
  },
  select: {
    padding: "10px",
    border: "1px solid #dce2ed",
    borderRadius: "8px",
    background: "white",
  },
  table: { width: "100%", borderCollapse: "collapse", marginTop: "20px" },
  th: {
    textAlign: "left",
    padding: "14px",
    background: "#f5f7fb",
    color: "#657087",
    fontSize: "13px",
  },
  td: {
    padding: "15px 14px",
    borderBottom: "1px solid #edf0f5",
    fontSize: "14px",
  },
  lowStatus: {
    background: "#fef3c7",
    color: "#92400e",
    padding: "6px 10px",
    borderRadius: "20px",
    fontSize: "12px",
  },
  outStatus: {
    background: "#fee2e2",
    color: "#991b1b",
    padding: "6px 10px",
    borderRadius: "20px",
    fontSize: "12px",
  },
  goodStatus: {
    background: "#dcfce7",
    color: "#166534",
    padding: "6px 10px",
    borderRadius: "20px",
    fontSize: "12px",
  },
  restockButton: {
    background: "#2563eb",
    color: "white",
    border: "none",
    borderRadius: "7px",
    padding: "8px 12px",
    cursor: "pointer",
  },
  empty: { padding: "25px", textAlign: "center", color: "#7b8498" },
  note: { color: "#7b8498", fontSize: "13px", marginTop: "20px" },
};
