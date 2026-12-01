// Times of a stay. All times are Cambodia local time, stored in
// bookings.start_at / end_at as "YYYY-MM-DD HH:MM:SS" strings, so the
// server's own timezone (UTC on Render) never matters.

// Guesthouse rules — change here when the owner confirms them
const CHECK_IN_TIME = "14:00";   // overnight guests arrive from
const CHECK_OUT_TIME = "12:00";  // overnight guests leave by
const CLEANING_MINUTES = 30;     // gap kept free between two stays

// Online short stays: start times every 30 minutes, ending by 22:00.
// The front desk (walk-in) can start a short stay at any time.
const SHORT_FIRST_START = "08:00";
const SHORT_LAST_END = "22:00";
const SLOT_MINUTES = 30;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// Bookings that still hold the room
const ACTIVE_STATUSES = "('pending', 'confirmed', 'checked_in')";

function nowInCambodia() {
    const now = new Date();
    const date = now.toLocaleDateString("en-CA", { timeZone: "Asia/Phnom_Penh" });
    const time = now.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Phnom_Penh",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    });
    return { date, time, datetime: `${date} ${time}:00` };
}

// "2026-12-01 10:30:00" + 90 -> "2026-12-01 12:00:00"
function addMinutes(datetime, minutes) {
    const d = new Date(`${datetime.replace(" ", "T")}Z`);
    d.setUTCMinutes(d.getUTCMinutes() + minutes);
    return d.toISOString().slice(0, 19).replace("T", " ");
}

function toMinutes(time) {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
}

function fromMinutes(minutes) {
    const h = String(Math.floor(minutes / 60)).padStart(2, "0");
    const m = String(minutes % 60).padStart(2, "0");
    return `${h}:${m}`;
}

// An overnight stay: from check-in time on the first day
// to check-out time on the last day
function nightRange(checkIn, checkOut) {
    return {
        start: `${checkIn} ${CHECK_IN_TIME}:00`,
        end: `${checkOut} ${CHECK_OUT_TIME}:00`
    };
}

function shortRange(date, startTime, hours) {
    const start = `${date} ${startTime}:00`;
    return { start, end: addMinutes(start, hours * 60) };
}

// rooms.short_stay_packages: JSON like [{"hours":3,"price":10}]
function parsePackages(value) {
    let list = value;
    if (typeof value === "string") {
        try {
            list = JSON.parse(value);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(list)) return [];

    return list
        .map((p) => ({ hours: Number(p?.hours), price: Number(p?.price) }))
        .filter((p) => Number.isInteger(p.hours) && p.hours >= 1 && p.hours <= 12 && p.price >= 0)
        .sort((a, b) => a.hours - b.hours);
}

// Clean up what the admin typed, ready to store (or null = no short stays)
function normalizePackages(value) {
    const list = parsePackages(value);
    const unique = list.filter((p, i) => list.findIndex((q) => q.hours === p.hours) === i).slice(0, 6);
    return unique.length ? JSON.stringify(unique) : null;
}

// Online start times for a package length on one day
function shortStartTimes(hours) {
    const times = [];
    const last = toMinutes(SHORT_LAST_END) - hours * 60;
    for (let m = toMinutes(SHORT_FIRST_START); m <= last; m += SLOT_MINUTES) {
        times.push(fromMinutes(m));
    }
    return times;
}

// SQL condition: an active booking overlaps [start, end] including the
// cleaning gap. Parameters: end, start.
const CLASH_SQL = `
    booking_status IN ${ACTIVE_STATUSES}
    AND start_at < DATE_ADD(?, INTERVAL ${CLEANING_MINUTES} MINUTE)
    AND DATE_ADD(end_at, INTERVAL ${CLEANING_MINUTES} MINUTE) > ?
`;

// Columns that describe a stay, for API replies
const STAY_COLUMNS = `
    bookings.stay_type,
    DATE_FORMAT(bookings.start_at, '%H:%i') AS start_time,
    DATE_FORMAT(bookings.end_at, '%H:%i') AS end_time,
    ROUND(TIMESTAMPDIFF(MINUTE, bookings.start_at, bookings.end_at) / 60, 1) AS stay_hours
`;

module.exports = {
    CHECK_IN_TIME,
    CHECK_OUT_TIME,
    CLEANING_MINUTES,
    SHORT_FIRST_START,
    SHORT_LAST_END,
    DATE_PATTERN,
    TIME_PATTERN,
    ACTIVE_STATUSES,
    CLASH_SQL,
    STAY_COLUMNS,
    nowInCambodia,
    addMinutes,
    nightRange,
    shortRange,
    parsePackages,
    normalizePackages,
    shortStartTimes
};
