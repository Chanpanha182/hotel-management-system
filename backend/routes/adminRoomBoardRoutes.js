const express = require("express");

const router = express.Router();

const db = require("../config/db");
const staffMiddleware = require("../middleware/staffMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");
const { STAY_COLUMNS, parsePackages, nowInCambodia } = require("../utils/stay");

// Work out what colour a room shows on the board.
// Order matters: maintenance > occupied > cleaning > arriving > available.
function boardStatus(room, stay, arrival) {
    if (room.status === "maintenance") return "maintenance";
    if (stay || room.status === "occupied") return "occupied";
    if (room.housekeeping === "dirty") return "cleaning";
    if (arrival) return "arriving";
    return "available";
}


// GET /api/admin/room-board
// Every room with its live status, current guest and next arrival.
router.get("/", staffMiddleware, (req, res) => {

    const now = nowInCambodia();
    const today = now.date;

    const roomsSql = `
        SELECT id, room_number, room_name, room_type, price, short_stay_packages, capacity, status, housekeeping
        FROM rooms
        ORDER BY LENGTH(room_number), room_number
    `;

    // Guests in the room now, plus bookings that have not ended yet
    const bookingsSql = `
        SELECT
            bookings.id,
            bookings.room_id,
            bookings.booking_status,
            DATE_FORMAT(bookings.check_in, '%Y-%m-%d') AS check_in,
            DATE_FORMAT(bookings.check_out, '%Y-%m-%d') AS check_out,
            ${STAY_COLUMNS},
            DATE_FORMAT(bookings.end_at, '%Y-%m-%d %H:%i:%s') AS end_at,
            bookings.guests,
            bookings.source,
            users.name AS guest_name,
            users.phone AS guest_phone
        FROM bookings
        INNER JOIN users ON bookings.user_id = users.id
        WHERE bookings.booking_status = 'checked_in'
           OR (
                bookings.booking_status IN ('pending', 'confirmed')
                AND bookings.end_at > ?
           )
        ORDER BY bookings.start_at ASC
    `;

    db.query(roomsSql, (err, rooms) => {

        if (err) {
            console.error(err);
            return res.status(500).json({ success: false, message: "Failed to load rooms." });
        }

        db.query(bookingsSql, [now.datetime], (err, bookings) => {

            if (err) {
                console.error(err);
                return res.status(500).json({ success: false, message: "Failed to load bookings." });
            }

            const data = rooms.map((room) => {
                const roomBookings = bookings.filter((b) => b.room_id === room.id);

                const found = roomBookings.find((b) => b.booking_status === "checked_in");

                // Past their check-out time and still not checked out
                const stay = found ? { ...found, overdue: found.end_at <= now.datetime } : null;

                // Should arrive today (or was due earlier and has not checked in yet)
                const arrival = stay ? null : roomBookings.find(
                    (b) => b.booking_status !== "checked_in" && b.check_in <= today
                ) || null;

                // The booking after that (bookings are sorted by start time)
                const next = roomBookings.find(
                    (b) => b.booking_status !== "checked_in" && b !== arrival
                ) || null;

                return {
                    ...room,
                    short_stay_packages: parsePackages(room.short_stay_packages),
                    board_status: boardStatus(room, stay, arrival),
                    stay,
                    arrival,
                    next
                };
            });

            res.json({ success: true, today, now: now.time, data });
        });
    });
});


// PUT /api/admin/room-board/:id/housekeeping  { housekeeping: "clean" | "dirty" }
router.put("/:id/housekeeping", adminMiddleware, (req, res) => {

    const { housekeeping } = req.body;

    if (!["clean", "dirty"].includes(housekeeping)) {
        return res.status(400).json({ success: false, message: "Invalid housekeeping value." });
    }

    db.query(
        "UPDATE rooms SET housekeeping = ? WHERE id = ?",
        [housekeeping, req.params.id],
        (err, result) => {

            if (err) {
                console.error(err);
                return res.status(500).json({ success: false, message: "Failed to update room." });
            }

            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: "Room not found." });
            }

            res.json({ success: true, message: `Room marked ${housekeeping}.` });
        }
    );
});


// PUT /api/admin/room-board/:id/maintenance  { maintenance: true | false }
router.put("/:id/maintenance", staffMiddleware, (req, res) => {

    const status = req.body.maintenance ? "maintenance" : "available";

    db.query(
        "UPDATE rooms SET status = ? WHERE id = ?",
        [status, req.params.id],
        (err, result) => {

            if (err) {
                console.error(err);
                return res.status(500).json({ success: false, message: "Failed to update room." });
            }

            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: "Room not found." });
            }

            res.json({ success: true, message: `Room set to ${status}.` });
        }
    );
});


module.exports = router;
