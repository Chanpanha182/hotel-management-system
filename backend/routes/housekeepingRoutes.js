const express = require("express");

const router = express.Router();

const db = require("../config/db");
const requireRole = require("../middleware/roleMiddleware");
const { sendOwnerAlert } = require("../utils/telegram");
const { nowInCambodia, addMinutes } = require("../utils/stay");

// Who may use each part
const canReport = requireRole(["admin", "housekeeping"], "Housekeeping access required.");
const canView = requireRole(["admin", "housekeeping", "receptionist"], "Staff access required.");
const ownerOnly = requireRole(["admin"], "Admin access required.");

// If a room has never been checked, look this far back for a guest
const FIRST_CHECK_HOURS = 72;

// "2026-12-03 09:15:00" -> "3 Dec 09:15"
function shortTime(datetime) {
    const d = new Date(`${datetime.replace(" ", "T")}Z`);
    const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return `${day} ${datetime.slice(11, 16)}`;
}


// GET /api/housekeeping
// Every room with what housekeeping needs to know (no guest names).
router.get("/", canView, async (req, res) => {
    const now = nowInCambodia();

    try {
        const [rooms] = await db.promise().query(`
            SELECT
                rooms.id,
                rooms.room_number,
                rooms.room_name,
                rooms.status,
                rooms.housekeeping,
                EXISTS (
                    SELECT 1 FROM bookings
                    WHERE bookings.room_id = rooms.id
                    AND bookings.booking_status = 'checked_in'
                ) AS guest_in_room,
                (
                    SELECT CONCAT(
                        housekeeping_logs.kind, '|',
                        DATE_FORMAT(housekeeping_logs.created_at, '%Y-%m-%d %H:%i:%s'), '|',
                        users.name
                    )
                    FROM housekeeping_logs
                    INNER JOIN users ON users.id = housekeeping_logs.user_id
                    WHERE housekeeping_logs.room_id = rooms.id
                    ORDER BY housekeeping_logs.created_at DESC, housekeeping_logs.id DESC
                    LIMIT 1
                ) AS last_log
            FROM rooms
            ORDER BY LENGTH(rooms.room_number), rooms.room_number
        `);

        const data = rooms.map(({ last_log, ...room }) => {
            const [kind, at, by] = last_log ? last_log.split("|") : [];
            return {
                ...room,
                guest_in_room: Boolean(room.guest_in_room),
                last_check: last_log ? { kind, at, by } : null,
                checked_today: Boolean(at && at.slice(0, 10) === now.date)
            };
        });

        res.json({ success: true, today: now.date, data });
    } catch (err) {
        console.error("Housekeeping list error:", err);
        res.status(500).json({ success: false, message: "Failed to load rooms." });
    }
});


// POST /api/housekeeping/rooms/:id/report  { kind: "cleaned" | "unused", note? }
// "cleaned" = the room had been used. If no guest was checked in to it since
// the last check, the owner gets an alert: the stay may not be in the system.
router.post("/rooms/:id/report", canReport, async (req, res) => {
    const kind = req.body.kind;
    const note = String(req.body.note || "").trim().slice(0, 255) || null;

    if (!["cleaned", "unused"].includes(kind)) {
        return res.status(400).json({ success: false, message: "Invalid report." });
    }

    const now = nowInCambodia();
    let conn;

    try {
        conn = await db.promise().getConnection();
        await conn.beginTransaction();

        const [rooms] = await conn.query(
            "SELECT id, room_number, housekeeping FROM rooms WHERE id = ? FOR UPDATE",
            [req.params.id]
        );
        const room = rooms[0];

        if (!room) {
            await conn.rollback();
            return res.status(404).json({ success: false, message: "Room not found." });
        }

        // Since when must a guest have been in the room?
        const [[last]] = await conn.query(
            `
            SELECT DATE_FORMAT(MAX(created_at), '%Y-%m-%d %H:%i:%s') AS at
            FROM housekeeping_logs
            WHERE room_id = ?
            `,
            [room.id]
        );
        const since = last?.at || addMinutes(now.datetime, -FIRST_CHECK_HOURS * 60);

        // A guest checked in to this room who was there at some point since then
        const [stays] = await conn.query(
            `
            SELECT id, booking_status
            FROM bookings
            WHERE room_id = ?
              AND booking_status IN ('checked_in', 'checked_out')
              AND checked_in_at IS NOT NULL
              AND checked_in_at <= ?
              AND (checked_out_at IS NULL OR checked_out_at >= ?)
            ORDER BY checked_in_at DESC
            LIMIT 1
            `,
            [room.id, now.datetime, since]
        );
        const stay = stays[0] || null;

        // A guest has left this room: it was used and must be cleaned
        if (kind === "unused" && room.housekeeping === "dirty") {
            await conn.rollback();
            return res.status(400).json({
                success: false,
                message: "This room needs cleaning after the last guest. Clean it, then tap \"Cleaned\"."
            });
        }

        if (kind === "unused" && stay?.booking_status === "checked_in") {
            await conn.rollback();
            return res.status(400).json({
                success: false,
                message: "A guest is staying in this room. Use \"Cleaned\" if you cleaned it."
            });
        }

        const suspicious = kind === "cleaned" && !stay;

        await conn.query(
            `
            INSERT INTO housekeeping_logs
                (room_id, user_id, kind, booking_id, suspicious, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            `,
            [room.id, req.user.id, kind, stay?.id || null, suspicious ? 1 : 0, note, now.datetime]
        );

        // Housekeeping has seen the room: it is clean now
        await conn.query("UPDATE rooms SET housekeeping = 'clean' WHERE id = ?", [room.id]);

        await conn.commit();

        if (suspicious) {
            const [[staff]] = await db.promise().query("SELECT name FROM users WHERE id = ?", [req.user.id]);

            sendOwnerAlert(
                [
                    "🚨 Possible unrecorded stay",
                    "",
                    `Room ${room.room_number} was reported USED by ${staff?.name || "housekeeping"} at ${shortTime(now.datetime)},`,
                    `but no guest was checked in to this room since ${shortTime(since)}.`,
                    note ? `Note: ${note}` : null,
                    "",
                    "Please check with the front desk whether this stay was paid and recorded."
                ]
                    .filter((line) => line !== null)
                    .join("\n")
            );
        }

        // Same answer either way: the housekeeper just records what they saw
        res.json({ success: true, message: `Room ${room.room_number} recorded.` });
    } catch (err) {
        if (conn) await conn.rollback().catch(() => {});
        console.error("Housekeeping report error:", err);
        res.status(500).json({ success: false, message: "Failed to save the report." });
    } finally {
        if (conn) conn.release();
    }
});


// GET /api/housekeeping/logs?days=14  (owner only)
// Recent housekeeping checks, with possible unrecorded stays flagged.
router.get("/logs", ownerOnly, async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
    const now = nowInCambodia();

    try {
        const [rows] = await db.promise().query(
            `
            SELECT
                housekeeping_logs.id,
                housekeeping_logs.kind,
                housekeeping_logs.suspicious,
                housekeeping_logs.booking_id,
                housekeeping_logs.note,
                DATE_FORMAT(housekeeping_logs.created_at, '%Y-%m-%d %H:%i') AS created_at,
                rooms.room_number,
                users.name AS staff_name
            FROM housekeeping_logs
            INNER JOIN rooms ON rooms.id = housekeeping_logs.room_id
            INNER JOIN users ON users.id = housekeeping_logs.user_id
            WHERE housekeeping_logs.created_at >= ?
            ORDER BY housekeeping_logs.created_at DESC, housekeeping_logs.id DESC
            LIMIT 300
            `,
            [addMinutes(now.datetime, -days * 24 * 60)]
        );

        res.json({
            success: true,
            data: rows.map((row) => ({ ...row, suspicious: Boolean(row.suspicious) }))
        });
    } catch (err) {
        console.error("Housekeeping log error:", err);
        res.status(500).json({ success: false, message: "Failed to load the log." });
    }
});


module.exports = router;
