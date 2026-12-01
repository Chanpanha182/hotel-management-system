// Helpers for overnight and short (hourly) stays.

export function isShortStay(booking) {
  return booking?.stay_type === "short";
}

// rooms.short_stay_packages arrives as JSON text like [{"hours":3,"price":10}]
export function parsePackages(value) {
  let list = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list)
    ? list
        .map((p) => ({ hours: Number(p?.hours), price: Number(p?.price) }))
        .filter((p) => p.hours > 0 && p.price >= 0)
        .sort((a, b) => a.hours - b.hours)
    : [];
}

// Today's date at the guesthouse, as YYYY-MM-DD
export function cambodiaToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Phnom_Penh" });
}

// "3.0" -> "3", "2.5" -> "2.5"
export function formatHours(value) {
  return String(Number(value));
}
