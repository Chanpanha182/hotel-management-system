import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Sparkles,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  BedDouble,
  Eye,
  X,
} from "lucide-react";

import AdminSidebar from "../components/AdminSidebar";
import LanguageSwitch from "../components/LanguageSwitch";
import { useLanguage } from "../i18n/useLanguage";
import { getStoredUser, isAdmin } from "../utils/auth";

const API = import.meta.env.VITE_API_URL + "/api/housekeeping";

const STATUS_STYLES = {
  dirty: "bg-amber-100 text-amber-800",
  guest: "bg-rose-100 text-rose-700",
  clean: "bg-emerald-100 text-emerald-700",
  maintenance: "bg-gray-200 text-gray-700",
};

function roomState(room) {
  if (room.status === "maintenance") return "maintenance";
  if (room.guest_in_room) return "guest";
  if (room.housekeeping === "dirty") return "dirty";
  return "clean";
}

// "2026-12-03 09:15:00" -> "09:15" (today) or "2 Dec 09:15"
function whenText(datetime, today, t) {
  if (!datetime) return "";
  const time = datetime.slice(11, 16);
  if (datetime.slice(0, 10) === today) return `${t("hk.today")} ${time}`;
  const [y, m, d] = datetime.slice(0, 10).split("-").map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day} ${time}`;
}

function AdminHousekeeping() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const owner = isAdmin(getStoredUser());

  const [rooms, setRooms] = useState([]);
  const [today, setToday] = useState("");
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);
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

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);

      try {
        const result = await request();
        setRooms(result.data || []);
        setToday(result.today || "");

        // The owner also sees the history of checks
        if (owner) {
          const history = await request("/logs?days=14");
          setLogs(history.data || []);
        }

        setError("");
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [request, owner]
  );

  useEffect(() => {
    // Load once when the page opens
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const report = async (room, kind) => {
    // The system has no guest for this room: make sure it really was used
    if (kind === "cleaned" && !room.guest_in_room && room.housekeeping !== "dirty") {
      if (!window.confirm(t("hk.confirmUsed", { room: room.room_number }))) return;
    }

    setBusyId(room.id);
    setNotice("");

    try {
      await request(`/rooms/${room.id}/report`, {
        method: "POST",
        body: JSON.stringify({ kind }),
      });
      setNotice(t("hk.saved", { room: room.room_number }));
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const done = rooms.filter((room) => room.checked_today).length;
  const alerts = logs.filter((log) => log.suspicious);

  return (
    <div className="flex min-h-screen bg-gray-50">
      <AdminSidebar />

      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
          {/* Header */}
          <header className="mb-6 pt-12 lg:pt-0">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-blue-600">
                  <Sparkles size={17} />
                  {t("hk.eyebrow")}
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">
                  {t("hk.title")}
                </h1>
                <p className="mt-2 text-sm text-gray-500 sm:text-base">{t("hk.subtitle")}</p>
              </div>

              <div className="flex items-center gap-3">
                <LanguageSwitch className="rounded-full bg-white px-1 py-1 shadow-sm ring-1 ring-black/5" />
                <button
                  type="button"
                  onClick={() => load(true)}
                  disabled={refreshing || loading}
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition hover:border-blue-300 hover:text-blue-600 disabled:opacity-60"
                >
                  <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
                  {t("hk.refresh")}
                </button>
              </div>
            </div>
          </header>

          {/* Progress */}
          {!loading && rooms.length > 0 && (
            <div className="mb-6 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
              <p className="text-sm font-semibold text-gray-900">
                {done === rooms.length
                  ? t("hk.allDone")
                  : t("hk.progress", { done, total: rooms.length })}
              </p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${(done / rooms.length) * 100}%` }}
                ></div>
              </div>
            </div>
          )}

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

          {/* Rooms */}
          {loading ? (
            <p className="py-10 text-center text-gray-500">{t("hk.loading")}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {rooms.map((room) => {
                const state = roomState(room);
                const last = room.last_check;

                return (
                  <article
                    key={room.id}
                    className={`rounded-2xl bg-white p-5 shadow-sm ring-1 ${
                      room.checked_today ? "ring-black/5" : "ring-amber-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-3xl font-bold text-gray-900">{room.room_number}</p>
                        <p className="truncate text-sm text-gray-500">{room.room_name}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLES[state]}`}>
                        {t(
                          {
                            dirty: "hk.statusDirty",
                            guest: "hk.statusGuest",
                            clean: "hk.statusClean",
                            maintenance: "hk.statusMaintenance",
                          }[state]
                        )}
                      </span>
                    </div>

                    <p className={`mt-3 text-sm ${room.checked_today ? "text-gray-500" : "font-medium text-amber-700"}`}>
                      {last
                        ? t("hk.lastCheck", {
                            when: whenText(last.at, today, t),
                            what: t(last.kind === "cleaned" ? "hk.kindCleaned" : "hk.kindUnused"),
                            by: last.by,
                          })
                        : t("hk.neverChecked")}
                      {last && !room.checked_today && <> · {t("hk.notCheckedToday")}</>}
                    </p>

                    <div className="mt-4 grid gap-2">
                      <button
                        type="button"
                        onClick={() => report(room, "cleaned")}
                        disabled={busyId === room.id}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:opacity-60"
                      >
                        <Sparkles size={17} />
                        {t("hk.btnCleaned")}
                      </button>

                      {/* "Not used" only makes sense for a clean, empty room */}
                      {!room.guest_in_room && room.housekeeping !== "dirty" && (
                        <button
                          type="button"
                          onClick={() => report(room, "unused")}
                          disabled={busyId === room.id}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-gray-700 ring-1 ring-gray-200 transition hover:bg-gray-50 disabled:opacity-60"
                        >
                          <Eye size={17} />
                          {t("hk.btnUnused")}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}

              {rooms.length === 0 && (
                <div className="rounded-2xl bg-white py-16 text-center text-gray-500 ring-1 ring-black/5 sm:col-span-2">
                  <BedDouble className="mx-auto mb-3 text-gray-300" size={40} />
                  No rooms yet.
                </div>
              )}
            </div>
          )}

          {/* Owner only: history and alerts (English, like the rest of admin) */}
          {owner && !loading && (
            <section className="mt-10 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5 sm:p-6">
              <h2 className="text-lg font-bold text-gray-900">Check history (last 14 days)</h2>
              <p className="mt-1 text-sm text-gray-500">
                A room reported as used with no guest checked in is flagged — the stay may have
                been sold without the system.
              </p>

              {alerts.length > 0 && (
                <p className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm font-medium text-red-800">
                  <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                  {alerts.length} possible unrecorded stay{alerts.length > 1 ? "s" : ""} in the last 14 days.
                </p>
              )}

              {logs.length === 0 ? (
                <p className="mt-4 text-sm text-gray-500">No checks recorded yet.</p>
              ) : (
                <ul className="mt-4 divide-y divide-gray-100">
                  {logs.map((log) => (
                    <li
                      key={log.id}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm ${
                        log.suspicious ? "text-red-800" : "text-gray-700"
                      }`}
                    >
                      <span className="w-28 shrink-0 text-gray-500">{whenText(`${log.created_at}:00`, today, t)}</span>
                      <span className="w-20 shrink-0 font-semibold">Room {log.room_number}</span>
                      <span className="w-24 shrink-0">{log.kind === "cleaned" ? "Cleaned" : "Not used"}</span>
                      <span className="text-gray-500">by {log.staff_name}</span>
                      {log.suspicious ? (
                        <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                          No guest recorded
                        </span>
                      ) : (
                        log.booking_id && (
                          <span className="text-xs text-gray-400">Booking #{log.booking_id}</span>
                        )
                      )}
                      {log.note && <span className="w-full text-xs text-gray-500">Note: {log.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export default AdminHousekeeping;
