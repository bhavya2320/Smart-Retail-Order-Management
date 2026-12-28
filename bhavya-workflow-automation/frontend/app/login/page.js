"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, setAuthTokens } from "../../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const payload = await apiRequest("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      setAuthTokens(payload.data);
      router.push("/");
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#f5f7fb" }}>
      <form onSubmit={submit} style={{ width: "360px", maxWidth: "calc(100% - 32px)", background: "white", borderRadius: "12px", padding: "28px", border: "1px solid #e8ecf3" }}>
        <h1 style={{ marginTop: 0 }}>VyaparMitra sign in</h1>
        {error && <p style={{ color: "#b91c1c" }}>{error}</p>}
        <label style={{ display: "block", marginBottom: "16px" }}>
          Email
          <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} style={{ display: "block", width: "100%", marginTop: "6px", padding: "10px", boxSizing: "border-box" }} />
        </label>
        <label style={{ display: "block", marginBottom: "16px" }}>
          Password
          <input type="password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} style={{ display: "block", width: "100%", marginTop: "6px", padding: "10px", boxSizing: "border-box" }} />
        </label>
        <button type="submit" disabled={loading} style={{ width: "100%", padding: "11px", background: "#2563eb", color: "white", border: 0, borderRadius: "8px" }}>
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
