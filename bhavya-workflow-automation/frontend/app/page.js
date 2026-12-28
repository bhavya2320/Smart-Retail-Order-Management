
"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";

const initialSalesData = [];
const initialProducts = [];
const initialOrders = [];

function MetricCard({ icon, label, value, change, color }) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-gray-500">{label}</span>
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl text-xl ${color}`}>
          {icon}
        </span>
      </div>
      <h2 className="mt-4 text-2xl font-bold text-gray-900">{value}</h2>
      <p className="mt-2 text-xs font-medium text-emerald-600">{change}</p>
    </div>
  );
}

export default function Home() {
  const [dashboard, setDashboard] = useState(null);
  const [salesData, setSalesData] = useState(initialSalesData);
  const [products, setProducts] = useState(initialProducts);
  const [orders, setOrders] = useState(initialOrders);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      Promise.all([
        apiRequest("/analytics/dashboard").catch(() => null),
        apiRequest("/analytics/sales?period=weekly").catch(() => null)
      ]).then(([dashboardPayload, salesPayload]) => {
        if (dashboardPayload?.data) setDashboard(dashboardPayload.data);
        if (salesPayload?.data?.series?.length) {
          setSalesData(salesPayload.data.series.map((row) => ({ day: row._id.slice(5), value: row.revenue })));
        }
        if (salesPayload?.data?.topProducts?.length) {
          setProducts(salesPayload.data.topProducts.map((row) => ({
            name: row._id,
            stock: row.unitsSold,
            status: "Sold"
          })));
          setOrders(salesPayload.data.topProducts.slice(0, 3).map((row) => ({
            name: row._id,
            customer: "Top product",
            frequency: `${row.unitsSold} units`,
            amount: `₹${row.revenue}`
          })));
        }
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="flex min-h-screen bg-[#f7f8fc] text-gray-900">

      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-[#172554] p-6 text-white md:flex">
        <div className="mb-10">
          <h1 className="text-xl font-bold">Retail<span className="text-blue-300">Flow</span></h1>
          <p className="mt-1 text-xs text-blue-200">Smart Management System</p>
        </div>

        <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-blue-300">
          Main Menu
        </p>

        <nav className="space-y-2">
          {[
            ["▦", "Dashboard", "/"],
            ["▤", "Sales Analytics", "/sales-analytics"],
            ["▣", "Automated Reports", "/reports"],
            ["⚠", "Low Stock Alerts", "/low-stock"],
            ["↻", "Repeat Orders", "/repeat-orders"],
          ].map(([icon, name, link], index) => (
            <a
              key={name}
              href={link}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition ${
                index === 0
                  ? "bg-blue-600 font-semibold text-white"
                  : "text-blue-100 hover:bg-blue-900"
              }`}
            >
              <span>{icon}</span>
              {name}
            </a>
          ))}
        </nav>

        <div className="mt-auto rounded-xl bg-blue-900 p-4">
          <p className="text-sm font-semibold">AI Assistant</p>
          <p className="mt-2 text-xs leading-5 text-blue-200">
            Monitor sales and inventory with intelligent automation.
          </p>
          <span className="mt-3 inline-block rounded-full bg-emerald-400/20 px-3 py-1 text-xs text-emerald-300">
            ● System Active
          </span>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1 p-5 md:p-8">

        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-gray-500">Overview / Dashboard</p>
            <h1 className="mt-2 text-2xl font-bold">Dashboard Overview</h1>
            <p className="mt-1 text-sm text-gray-500">
              Welcome back! Here&apos;s what&apos;s happening with your store.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-600">
              📅 This Week
            </span>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 font-bold text-blue-700">
              S
            </div>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon="₹" label="Total Revenue" value={dashboard ? `₹${dashboard.totalRevenue}` : "Loading"} change="Backend recorded revenue" color="bg-blue-50 text-blue-600" />
          <MetricCard icon="▣" label="Total Orders" value={dashboard ? dashboard.totalOrders : "Loading"} change="All shop orders" color="bg-purple-50 text-purple-600" />
          <MetricCard icon="📦" label="Total Products" value={dashboard ? dashboard.totalProducts : "Loading"} change="Across all categories" color="bg-emerald-50 text-emerald-600" />
          <MetricCard icon="⚠" label="Low Stock Items" value={dashboard ? dashboard.lowStockCount : "Loading"} change="Requires attention" color="bg-orange-50 text-orange-600" />
        </section>

        <section className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm xl:col-span-2">
            <h2 className="font-bold">Sales Analytics</h2>
            <p className="mt-1 text-sm text-gray-500">Weekly revenue overview</p>

            <div className="mt-8 flex h-52 items-end justify-around gap-3 border-b border-gray-100 pb-2">
              {salesData.map((item) => (
                <div key={item.day} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                  <div
                    className="w-full max-w-12 rounded-t-lg bg-blue-500 hover:bg-blue-700"
                    style={{ height: `${item.value}%` }}
                    title={`${item.value}%`}
                  />
                  <span className="text-xs text-gray-500">{item.day}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-gray-400">Live weekly sales data.</p>
          </div>

          <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
            <h2 className="font-bold">Inventory Alerts</h2>
            <p className="mt-1 text-sm text-gray-500">Products needing attention</p>
            <div className="mt-5 space-y-4">
              {products.map((product) => (
                <div key={product.name} className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
                  <div>
                    <p className="text-sm font-semibold">{product.name}</p>
                    <p className="mt-1 text-xs text-gray-500">{product.stock} units remaining</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-xs font-semibold ${
                    product.status === "Critical"
                      ? "bg-red-50 text-red-600"
                      : "bg-orange-50 text-orange-600"
                  }`}>
                    {product.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
          <h2 className="font-bold">Repeat Order Insights</h2>
          <p className="mt-1 text-sm text-gray-500">Customers with recurring purchases</p>

          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[500px] text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-gray-400">
                  <th className="pb-3">Product</th>
                  <th className="pb-3">Customer</th>
                  <th className="pb-3">Purchase Frequency</th>
                  <th className="pb-3">Total Value</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.customer} className="border-b border-gray-100">
                    <td className="py-4 font-semibold">{order.name}</td>
                    <td className="py-4 text-gray-600">{order.customer}</td>
                    <td className="py-4 text-gray-600">{order.frequency}</td>
                    <td className="py-4 font-semibold">{order.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="mt-8 text-center text-xs text-gray-400">
          Smart Retail Order Management · AI Dashboard & Automation
        </footer>
      </main>
    </div>
  );
}
