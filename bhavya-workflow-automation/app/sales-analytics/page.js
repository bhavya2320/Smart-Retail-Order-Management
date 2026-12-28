
"use client";

import { useState } from "react";

const sales = {
  Daily: {
    revenue: "₹18,500",
    orders: "95",
    growth: "+8.5%",
    values: [35, 55, 45, 75, 60, 90, 70],
  },
  Weekly: {
    revenue: "₹1,25,000",
    orders: "650",
    growth: "+12.5%",
    values: [45, 65, 52, 82, 68, 95, 75],
  },
  Monthly: {
    revenue: "₹5,40,000",
    orders: "2,850",
    growth: "+18.2%",
    values: [55, 70, 62, 85, 72, 95, 88],
  },
};

const products = [
  { name: "Wireless Headphones", sold: 320, revenue: "₹1,60,000" },
  { name: "Smart Watch", sold: 250, revenue: "₹1,25,000" },
  { name: "Bluetooth Speaker", sold: 180, revenue: "₹90,000" },
  { name: "USB Type-C Cable", sold: 150, revenue: "₹45,000" },
];

export default function SalesAnalytics() {
  const [period, setPeriod] = useState("Weekly");
  const data = sales[period];

  return (
    <div className="min-h-screen bg-[#f7f8fc] p-5 md:p-8">

      <header className="mb-8">
        <a href="/" className="text-sm text-blue-600 hover:underline">
          ← Back to Dashboard
        </a>
        <h1 className="mt-4 text-3xl font-bold text-gray-900">
          Sales Analytics
        </h1>
        <p className="mt-2 text-sm text-gray-500">
          Track your store's sales performance and revenue trends.
        </p>
      </header>

      {/* Period Filter */}
      <div className="mb-6 flex flex-wrap gap-2">
        {["Daily", "Weekly", "Monthly"].map((item) => (
          <button
            key={item}
            onClick={() => setPeriod(item)}
            className={`rounded-xl px-5 py-2.5 text-sm font-semibold transition ${
              period === item
                ? "bg-blue-600 text-white shadow"
                : "border border-gray-200 bg-white text-gray-600 hover:bg-blue-50"
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      {/* Summary Cards */}
      <section className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-500">Total Revenue</p>
          <h2 className="mt-3 text-3xl font-bold text-gray-900">
            {data.revenue}
          </h2>
          <p className="mt-2 text-sm text-emerald-600">
            ↑ {data.growth} compared to previous period
          </p>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-500">Total Orders</p>
          <h2 className="mt-3 text-3xl font-bold text-gray-900">
            {data.orders}
          </h2>
          <p className="mt-2 text-sm text-gray-500">
            Orders received during {period.toLowerCase()} period
          </p>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-500">Sales Growth</p>
          <h2 className="mt-3 text-3xl font-bold text-emerald-600">
            {data.growth}
          </h2>
          <p className="mt-2 text-sm text-gray-500">
            Compared with previous period
          </p>
        </div>
      </section>

      {/* Sales Chart */}
      <section className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
        <div className="mb-8">
          <h2 className="text-xl font-bold text-gray-900">
            Revenue Performance
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            {period} sales performance overview
          </p>
        </div>

        <div className="flex h-64 items-end justify-around gap-3 border-b border-gray-100 pb-2">
          {data.values.map((value, index) => (
            <div
              key={index}
              className="flex h-full flex-1 flex-col items-center justify-end gap-2"
            >
              <div
                className="w-full max-w-14 rounded-t-lg bg-blue-500 transition-all duration-300 hover:bg-blue-700"
                style={{ height: `${value}%` }}
                title={`${value}%`}
              />
              <span className="text-xs text-gray-500">
                {period === "Monthly"
                  ? `W${index + 1}`
                  : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][index]}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-gray-400">
          Illustrative analytics data. Values will be connected to the backend later.
        </p>
      </section>

      {/* Top Products */}
      <section className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-gray-900">
          Best-Selling Products
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          Products generating the highest sales
        </p>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[500px] text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase text-gray-400">
                <th className="pb-4">Product</th>
                <th className="pb-4">Units Sold</th>
                <th className="pb-4">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.name} className="border-b border-gray-100">
                  <td className="py-5 font-semibold text-gray-800">
                    {product.name}
                  </td>
                  <td className="py-5 text-gray-600">{product.sold}</td>
                  <td className="py-5 font-semibold text-gray-800">
                    {product.revenue}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="mt-8 text-center text-xs text-gray-400">
        Smart Retail Order Management · Sales Analytics
      </footer>
    </div>
  );
}