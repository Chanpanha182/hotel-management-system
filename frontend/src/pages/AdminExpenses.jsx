import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Wallet,
  ChevronLeft,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  AlertCircle,
  CheckCircle2,
  X,
  Receipt,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";

import AdminSidebar from "../components/AdminSidebar";

const API = import.meta.env.VITE_API_URL + "/api/admin/expenses";

const CATEGORIES = [
  { value: "electricity", label: "Electricity" },
  { value: "water", label: "Water" },
  { value: "maintenance", label: "Maintenance" },
  { value: "internet", label: "Internet" },
  { value: "salary", label: "Staff salary" },
  { value: "supplies", label: "Supplies" },
  { value: "other", label: "Other" },
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]));

// Chart colours: categorical slots 1 and 2 of the validated palette
const REVENUE_COLOR = "#257de0";
const EXPENSE_COLOR = "#f47230";

const money = (value) =>
  `$${Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const moneyShort = (value) => `$${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

function cambodiaToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Phnom_Penh" });
}

// "2026-12" -> "December 2026" / short "Dec"
function monthName(month, style = "long") {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", {
    month: style,
    ...(style === "long" ? { year: "numeric" } : {}),
  });
}

function shiftMonth(month, delta) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// "2026-12-05" -> "5 Dec"
function shortDate(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

const inputClass =
  "mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-gray-900 outline-none transition focus:border-gray-900 focus:ring-2 focus:ring-gray-900/10";

function emptyForm(month) {
  const today = cambodiaToday();
  return {
    id: null,
    expense_date: today.startsWith(month) ? today : `${month}-01`,
    category: "electricity",
    amount: "",
    note: "",
  };
}

function AdminExpenses() {
  const navigate = useNavigate();

  const [month, setMonth] = useState(cambodiaToday().slice(0, 7));
  const [expenses, setExpenses] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(() => emptyForm(cambodiaToday().slice(0, 7)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = useCallback(
    async (path = "", options = {}) => {
      const response = await fetch(`${API}${path}`, {
        ...options,
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      const result = await response.json().catch(() => ({}));

      if (response.status === 401) {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        navigate("/login");
        throw new Error("Your session has expired. Please log in again.");
      }

      if (!response.ok) {
        throw new Error(result?.message || "Something went wrong.");
      }

      return result;
    },
    [navigate]
  );

  const load = useCallback(async () => {
    try {
      const [list, totals] = await Promise.all([
        request(`?month=${month}`),
        request(`/summary?month=${month}&months=6`),
      ]);
      setExpenses(list.data || []);
      setSummary(totals);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [request, month]);

  useEffect(() => {
    // Load whenever the month changes
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const changeMonth = (next) => {
    setMonth(next);
    setForm(emptyForm(next));
    setNotice("");
  };

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");

    try {
      const body = JSON.stringify({
        expense_date: form.expense_date,
        category: form.category,
        amount: Number(form.amount),
        note: form.note,
      });

      const result = form.id
        ? await request(`/${form.id}`, { method: "PUT", body })
        : await request("", { method: "POST", body });

      setNotice(result.message);
      // Jump to the month of the saved expense so it is visible
      const savedMonth = form.expense_date.slice(0, 7);
      if (savedMonth !== month) {
        changeMonth(savedMonth);
      } else {
        setForm(emptyForm(month));
        await load();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const edit = (expense) => {
    setForm({
      id: expense.id,
      expense_date: expense.expense_date,
      category: expense.category,
      amount: String(Number(expense.amount)),
      note: expense.note || "",
    });
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const remove = async (expense) => {
    if (!window.confirm(`Delete ${CATEGORY_LABEL[expense.category]} ${money(expense.amount)} on ${shortDate(expense.expense_date)}?`)) {
      return;
    }

    try {
      const result = await request(`/${expense.id}`, { method: "DELETE" });
      setNotice(result.message);
      if (form.id === expense.id) setForm(emptyForm(month));
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const current = summary?.current;
  const isLoss = current && current.profit < 0;
  const categoryMax = Math.max(1, ...(summary?.categories || []).map((c) => c.total));
  const chartData = (summary?.months || []).map((m) => ({ ...m, label: monthName(m.month, "short") }));

  return (
    <div className="flex min-h-screen bg-gray-50">
      <AdminSidebar />

      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-10">
          {/* Header */}
          <header className="mb-8 pt-12 lg:pt-0">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-blue-600">
                  <Wallet size={17} />
                  MONEY
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">
                  Profit &amp; Expenses
                </h1>
                <p className="mt-2 text-sm text-gray-500 sm:text-base">
                  Record running costs to see the real profit each month. Profit = paid revenue − expenses.
                </p>
              </div>

              {/* Month picker */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => changeMonth(shiftMonth(month, -1))}
                  className="rounded-xl border border-gray-200 bg-white p-2.5 text-gray-600 shadow-sm transition hover:text-gray-900"
                  aria-label="Previous month"
                >
                  <ChevronLeft size={18} />
                </button>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => e.target.value && changeMonth(e.target.value)}
                  className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm"
                  aria-label="Month"
                />
                <button
                  type="button"
                  onClick={() => changeMonth(shiftMonth(month, 1))}
                  className="rounded-xl border border-gray-200 bg-white p-2.5 text-gray-600 shadow-sm transition hover:text-gray-900"
                  aria-label="Next month"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>
          </header>

          {/* Summary tiles */}
          <section className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Tile label="Revenue (paid)" value={current ? money(current.revenue) : "—"} hint={monthName(month)} />
            <Tile label="Expenses" value={current ? money(current.expenses) : "—"} hint={`${expenses.length} entr${expenses.length === 1 ? "y" : "ies"}`} />
            <Tile
              label={isLoss ? "Loss" : "Profit"}
              value={current ? money(Math.abs(current.profit)) : "—"}
              hint="Revenue − Expenses"
              tone={isLoss ? "loss" : "profit"}
            />
            <Tile
              label="Profit margin"
              value={current?.margin === null || current?.margin === undefined ? "—" : `${current.margin}%`}
              hint={current?.margin === null ? "No revenue this month" : "Profit ÷ Revenue"}
            />
          </section>

          {notice && (
            <div className="mb-6 flex items-center gap-2 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800 ring-1 ring-emerald-100">
              <CheckCircle2 size={18} />
              <span className="flex-1">{notice}</span>
              <button type="button" onClick={() => setNotice("")} aria-label="Close message">
                <X size={16} />
              </button>
            </div>
          )}

          {error && (
            <div className="mb-6 flex items-center gap-2 rounded-xl bg-red-50 p-4 text-sm text-red-700 ring-1 ring-red-100">
              <AlertCircle size={18} />
              {error}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
            {/* Add / edit form */}
            <section className="h-fit rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5 sm:p-6">
              <h2 className="text-lg font-bold text-gray-900">{form.id ? "Edit expense" : "Add expense"}</h2>

              <form onSubmit={submit} className="mt-4 space-y-4">
                <label className="block text-sm font-medium text-gray-700">
                  Date
                  <input type="date" value={form.expense_date} onChange={update("expense_date")} className={inputClass} required />
                </label>

                <label className="block text-sm font-medium text-gray-700">
                  Category
                  <select value={form.category} onChange={update("category")} className={inputClass}>
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm font-medium text-gray-700">
                  Amount ($)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.amount}
                    onChange={update("amount")}
                    placeholder="e.g. 45.50"
                    className={inputClass}
                    required
                  />
                </label>

                <label className="block text-sm font-medium text-gray-700">
                  Note <span className="font-normal text-gray-400">(optional)</span>
                  <input
                    value={form.note}
                    onChange={update("note")}
                    maxLength={255}
                    placeholder="e.g. Fixed AC in room 103"
                    className={inputClass}
                  />
                </label>

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-gray-800 disabled:opacity-60"
                  >
                    <Plus size={16} />
                    {saving ? "Saving…" : form.id ? "Save changes" : "Add expense"}
                  </button>
                  {form.id && (
                    <button
                      type="button"
                      onClick={() => setForm(emptyForm(month))}
                      className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </section>

            <div className="min-w-0 space-y-6">
              {/* Expenses of the month */}
              <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5 sm:p-6">
                <h2 className="text-lg font-bold text-gray-900">Expenses in {monthName(month)}</h2>

                {loading ? (
                  <p className="mt-4 text-sm text-gray-500">Loading…</p>
                ) : expenses.length === 0 ? (
                  <div className="py-10 text-center text-sm text-gray-500">
                    <Receipt className="mx-auto mb-3 text-gray-300" size={36} />
                    No expenses recorded for this month yet.
                  </div>
                ) : (
                  <ul className="mt-4 divide-y divide-gray-100">
                    {expenses.map((expense) => (
                      <li key={expense.id} className="flex items-center gap-3 py-3">
                        <span className="w-14 shrink-0 text-sm text-gray-500">{shortDate(expense.expense_date)}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-gray-900">{CATEGORY_LABEL[expense.category]}</p>
                          {expense.note && <p className="truncate text-xs text-gray-500">{expense.note}</p>}
                        </div>
                        <span className="shrink-0 text-sm font-semibold text-gray-900">{money(expense.amount)}</span>
                        <button
                          type="button"
                          onClick={() => edit(expense)}
                          className="rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
                          aria-label="Edit expense"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(expense)}
                          className="rounded-lg p-2 text-gray-400 transition hover:bg-red-50 hover:text-red-600"
                          aria-label="Delete expense"
                        >
                          <Trash2 size={15} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Where the money went (one series: a single hue, sorted) */}
              {summary?.categories?.length > 0 && (
                <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5 sm:p-6">
                  <h2 className="text-lg font-bold text-gray-900">Expenses by category</h2>
                  <ul className="mt-4 space-y-3">
                    {summary.categories.map((c) => (
                      <li key={c.category} className="grid grid-cols-[110px_1fr_80px] items-center gap-3 text-sm">
                        <span className="text-gray-700">{CATEGORY_LABEL[c.category]}</span>
                        <span className="h-2.5 rounded-full bg-gray-100">
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${(c.total / categoryMax) * 100}%`, backgroundColor: EXPENSE_COLOR }}
                          ></span>
                        </span>
                        <span className="text-right font-semibold text-gray-900">{money(c.total)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Last 6 months */}
              {chartData.length > 0 && (
                <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5 sm:p-6">
                  <h2 className="text-lg font-bold text-gray-900">Last 6 months</h2>
                  <p className="mt-1 text-sm text-gray-500">Paid revenue and expenses per month.</p>

                  <div className="mt-4 h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} barGap={2} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke="#eeeeee" />
                        <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#e5e5e5" }} tick={{ fill: "#666666", fontSize: 12 }} />
                        <YAxis tickLine={false} axisLine={false} tick={{ fill: "#666666", fontSize: 12 }} tickFormatter={moneyShort} width={60} />
                        <Tooltip
                          cursor={{ fill: "rgba(0,0,0,0.04)" }}
                          formatter={(value, name) => [money(value), name]}
                          labelFormatter={(_, payload) => (payload?.[0] ? monthName(payload[0].payload.month) : "")}
                        />
                        <Legend iconType="circle" wrapperStyle={{ fontSize: 13, color: "#191919" }} />
                        <Bar dataKey="revenue" name="Revenue" fill={REVENUE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={28} />
                        <Bar dataKey="expenses" name="Expenses" fill={EXPENSE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* The same numbers as a table */}
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase text-gray-500">
                          <th className="py-2 font-semibold">Month</th>
                          <th className="py-2 text-right font-semibold">Revenue</th>
                          <th className="py-2 text-right font-semibold">Expenses</th>
                          <th className="py-2 text-right font-semibold">Profit</th>
                          <th className="py-2 text-right font-semibold">Margin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {[...chartData].reverse().map((m) => (
                          <tr key={m.month} className={m.month === month ? "font-semibold" : ""}>
                            <td className="py-2 text-gray-900">{monthName(m.month)}</td>
                            <td className="py-2 text-right text-gray-700">{money(m.revenue)}</td>
                            <td className="py-2 text-right text-gray-700">{money(m.expenses)}</td>
                            <td className={`py-2 text-right ${m.profit < 0 ? "text-red-700" : "text-gray-900"}`}>
                              {m.profit < 0 ? `−${money(-m.profit)}` : money(m.profit)}
                            </td>
                            <td className="py-2 text-right text-gray-700">{m.margin === null ? "—" : `${m.margin}%`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function Tile({ label, value, hint, tone }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 sm:p-5">
      <p className="text-sm text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone === "loss" ? "text-red-700" : "text-gray-900"}`}>
        {tone === "loss" && "−"}
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-gray-400">{hint}</p>}
    </div>
  );
}

export default AdminExpenses;
