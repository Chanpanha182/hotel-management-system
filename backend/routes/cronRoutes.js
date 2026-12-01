const express = require("express");
const crypto = require("crypto");

const router = express.Router();

const db = require("../config/db");
const { sendTelegramMessage } = require("../utils/telegram");
const { nowInCambodia } = require("../utils/stay");

// Scheduled jobs call these routes (see .github/workflows). They are not
// for people: the caller must send the shared secret from CRON_SECRET.
function requireCronSecret(req, res, next) {
    const expected = process.env.CRON_SECRET || "";
    const given = String(req.get("X-Cron-Secret") || "");

    if (!expected) {
        return res.status(503).json({ success: false, message: "CRON_SECRET is not set." });
    }

    const a = Buffer.from(expected);
    const b = Buffer.from(given);

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ success: false, message: "Not allowed." });
    }

    next();
}


// POST /api/cron/checkout-reminder
// Telegram list of guests who must leave today, and anyone already overdue.
router.post("/checkout-reminder", requireCronSecret, async (req, res) => {
    const now = nowInCambodia();

    try {
        const [rows] = await db.promise().query(
            `
            SELECT
                rooms.room_number,
                users.name AS guest_name,
                users.phone AS guest_phone,
                bookings.stay_type,
                DATE_FORMAT(bookings.end_at, '%Y-%m-%d') AS end_date,
                DATE_FORMAT(bookings.end_at, '%H:%i') AS end_time,
                DATE_FORMAT(bookings.end_at, '%e %b') AS end_day
            FROM bookings
            INNER JOIN rooms ON bookings.room_id = rooms.id
            INNER JOIN users ON bookings.user_id = users.id
            WHERE bookings.booking_status = 'checked_in'
              AND DATE(bookings.end_at) <= ?
            ORDER BY bookings.end_at, LENGTH(rooms.room_number), rooms.room_number
            `,
            [now.date]
        );

        if (rows.length === 0) {
            return res.json({ success: true, sent: false, message: "Nobody is due out today." });
        }

        const line = (r, when) =>
            `• Room ${r.room_number} – ${r.guest_name}${r.guest_phone ? ` (${r.guest_phone})` : ""} – ${when}`;

        const overdue = rows.filter((r) => r.end_date < now.date);
        const today = rows.filter((r) => r.end_date === now.date);

        const parts = [`⏰ Check-out reminder (${now.time})`];

        if (today.length) {
            parts.push(
                "",
                "Due out today:",
                ...today.map((r) =>
                    line(r, r.stay_type === "short" ? `short stay until ${r.end_time}` : r.end_time)
                )
            );
        }

        if (overdue.length) {
            parts.push(
                "",
                "⚠️ Overdue (should have left earlier):",
                ...overdue.map((r) => line(r, `since ${r.end_day} ${r.end_time}`))
            );
        }

        parts.push("", "Open the Room Board to check them out, or extend the stay.");

        await sendTelegramMessage(parts.join("\n"));

        res.json({ success: true, sent: true, rooms: rows.length });
    } catch (err) {
        console.error("Check-out reminder error:", err);
        res.status(500).json({ success: false, message: "Failed to send the reminder." });
    }
});


module.exports = router;
