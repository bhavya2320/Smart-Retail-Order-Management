const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1";

export function getAccessToken() {
  return typeof window === "undefined"
    ? null
    : window.localStorage.getItem("vyaparmitra_access_token");
}

export function setAuthTokens({ accessToken, refreshToken }) {
  if (typeof window === "undefined") return;
  if (accessToken) window.localStorage.setItem("vyaparmitra_access_token", accessToken);
  if (refreshToken) window.localStorage.setItem("vyaparmitra_refresh_token", refreshToken);
}

export function clearAuthTokens() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem("vyaparmitra_access_token");
  window.localStorage.removeItem("vyaparmitra_refresh_token");
}

async function refreshAccessToken() {
  const refreshToken = typeof window === "undefined"
    ? null
    : window.localStorage.getItem("vyaparmitra_refresh_token");
  if (!refreshToken) return false;

  const response = await fetch(`${API_URL}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken })
  });
  if (!response.ok) {
    clearAuthTokens();
    return false;
  }
  const payload = await response.json();
  setAuthTokens(payload.data);
  return true;
}

export async function apiRequest(path, options = {}) {
  const send = async () => {
    const token = getAccessToken();
    return fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    });
  };

  let response = await send();
  if (response.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) response = await send();
  }
  const payload = await response.json().catch(() => ({
    success: false,
    message: "The server returned an invalid response."
  }));
  if (!response.ok) {
    const error = new Error(payload.message || "API request failed");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}
