const express = require("express");

const router = express.Router();

const db = require("../config/db");
const authMiddleware = require("../middleware/authMiddleware");
const { sendBookingEmail } = require("../utils/email");
const { notifyBooking } = require("../utils/telegram");
const { REVIEWABLE_SQL } = require("./reviewRoutes");
const {
    DATE_PATTERN,
    TIME_PATTERN,
    CLASH_SQL,
    STAY_COLUMNS,
    nowInCambodia,
    nightRange,
    shortRange,
    parsePackages,
    shortStartTimes
} = require("../utils/stay");


// ========================================
// CREATE BOOKING
// Overnight: { room_id, check_in, check_out, guests, special_request }
// Short stay: { room_id, stay_type: "short", date, start_time, hours, guests, special_request }
// ========================================

class BookingError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

router.post("/", authMiddleware, async (req, res) => {

    const { room_id, guests, special_request } = req.body;
    const isShort = req.body.stay_type === "short";
    const today = nowInCambodia();

    if (!room_id || !guests) {
        return res.status(400).json({ success: false, message: "Room and guests are required." });
    }

    if (!Number.isInteger(Number(guests)) || Number(guests) < 1) {
        return res.status(400).json({ success: false, message: "Guests must be at least 1." });
    }

    let conn;

    try {
        conn = await db.promise().getConnection();
        await conn.beginTransaction();

        // Lock the room so two guests cannot book the same time together
        const [rooms] = await conn.query("SELECT * FROM rooms WHERE id = ? FOR UPDATE", [room_id]);
        const room = rooms[0];

        if (!room) throw new BookingError(404, "Room not found.");

        if (Number(guests) > room.capacity) {
            throw new BookingError(400, `This room can accommodate maximum ${room.capacity} guests.`);
        }

        let checkIn;
        let checkOut;
        let range;
        let nights = 0;
        let hours = 0;
        let totalAmount;

        if (isShort) {
            const { date, start_time } = req.body;
            hours = Number(req.body.hours);

            if (!DATE_PATTERN.test(date || "") || !TIME_PATTERN.test(start_time || "")) {
                throw new BookingError(400, "Please choose a day and a start time.");
            }

            const pack = parsePackages(room.short_stay_packages).find((p) => p.hours === hours);
            if (!pack) throw new BookingError(400, "This room has no short stay of that length.");

            // Only the start times shown online, and not in the past
            if (!shortStartTimes(hours).includes(start_time)) {
                throw new BookingError(400, "Please choose one of the listed start times.");
            }
            if (date < today.date || (date === today.date && start_time <= today.time)) {
                throw new BookingError(400, "That start time has already passed.");
            }

            range = shortRange(date, start_time, hours);
            checkIn = date;
            checkOut = range.end.slice(0, 10);
            totalAmount = pack.price;
        } else {
            checkIn = req.body.check_in;
            checkOut = req.body.check_out;

            if (!DATE_PATTERN.test(checkIn || "") || !DATE_PATTERN.test(checkOut || "")) {
                throw new BookingError(400, "Invalid check-in or check-out date.");
            }
            if (checkOut <= checkIn) {
                throw new BookingError(400, "Check-out date must be after check-in date.");
            }
            if (checkIn < today.date) {
                throw new BookingError(400, "Check-in date cannot be in the past.");
            }

            nights = Math.round(
                (new Date(`${checkOut}T00:00:00Z`) - new Date(`${checkIn}T00:00:00Z`)) / 86400000
            );
            range = nightRange(checkIn, checkOut);
            totalAmount = Number(room.price) * nights;
        }

        if (room.status === "maintenance") {
            throw new BookingError(409, "This room is not available right now.");
        }

        const [clash] = await conn.query(
            `SELECT id FROM bookings WHERE room_id = ? AND ${CLASH_SQL} LIMIT 1`,
            [room_id, range.end, range.start]
        );

        if (clash.length) {
            throw new BookingError(
                409,
                isShort
                    ? "This room is already booked at that time."
                    : "This room is already booked for the selected dates."
            );
        }

        const [result] = await conn.query(
            `
            INSERT INTO bookings
                (user_id, room_id, check_in, check_out, start_at, end_at,
                 stay_type, guests, special_request, total_amount)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `,
            [
                req.user.id, room_id, checkIn, checkOut, range.start, range.end,
                isShort ? "short" : "night", guests, special_request || null, totalAmount
            ]
        );

        await conn.commit();

        sendBookingEmail(result.insertId, "received");
        notifyBooking(result.insertId, "new");

        res.status(201).json({
            success: true,
            message: "Booking created successfully!",
            data: {
                booking_id: result.insertId,
                room_id,
                check_in: checkIn,
                check_out: checkOut,
                stay_type: isShort ? "short" : "night",
                start_time: range.start.slice(11, 16),
                end_time: range.end.slice(11, 16),
                stay_hours: hours,
                guests,
                nights,
                total_amount: totalAmount,
                booking_status: "pending"
            }
        });
    } catch (err) {
        if (conn) await conn.rollback().catch(() => {});

        if (err instanceof BookingError) {
            return res.status(err.status).json({ success: false, message: err.message });
        }

        console.error(err);
        res.status(500).json({ success: false, message: "Failed to create booking." });
    } finally {
        if (conn) conn.release();
    }
});


// ========================================
// GET MY BOOKINGS
// ========================================

router.get("/my-bookings", authMiddleware, (req, res) => {

    const sql = `
        SELECT
            bookings.id,
            bookings.check_in,
            bookings.check_out,
            ${STAY_COLUMNS},
            bookings.guests,
            bookings.special_request,
            bookings.total_amount,
            bookings.booking_status,
            bookings.created_at,

            rooms.room_number,
            rooms.room_name,
            rooms.room_type,
            rooms.price,
            rooms.image,

            reviews.id AS review_id,
            reviews.rating AS review_rating,
            (reviews.id IS NULL AND ${REVIEWABLE_SQL}) AS can_review

        FROM bookings

        INNER JOIN rooms
            ON bookings.room_id = rooms.id

        LEFT JOIN reviews
            ON reviews.booking_id = bookings.id

        WHERE bookings.user_id = ?

        ORDER BY bookings.created_at DESC
    `;

    db.query(
        sql,
        [req.user.id],
        (err, results) => {

            if (err) {
                console.error(err);

                return res.status(500).json({
                    success: false,
                    message: "Failed to fetch bookings."
                });
            }

            res.json({
                success: true,
                data: results
            });

        }
    );

});

// PUT /api/bookings/:id/cancel
router.put("/:id/cancel", authMiddleware, (req, res) => {
    const { id } = req.params;

    const checkSql = `
        SELECT
            id,
            user_id,
            booking_status
        FROM bookings
        WHERE id = ?
        AND user_id = ?
    `;

    db.query(
        checkSql,
        [id, req.user.id],
        (err, results) => {

            if (err) {
                console.error(err);

                return res.status(500).json({
                    success: false,
                    message: "Failed to check booking."
                });
            }

            if (results.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Booking not found."
                });
            }

            const booking = results[0];

            if (booking.booking_status === "cancelled") {
                return res.status(400).json({
                    success: false,
                    message: "This booking is already cancelled."
                });
            }

            if (booking.booking_status === "checked_out") {
                return res.status(400).json({
                    success: false,
                    message: "A completed booking cannot be cancelled."
                });
            }

            const updateSql = `
                UPDATE bookings
                SET booking_status = 'cancelled'
                WHERE id = ?
                AND user_id = ?
            `;

            db.query(
                updateSql,
                [id, req.user.id],
                (err) => {

                    if (err) {
                        console.error(err);

                        return res.status(500).json({
                            success: false,
                            message: "Failed to cancel booking."
                        });
                    }

                    notifyBooking(id, "cancelled_by_guest");

                    res.json({
                        success: true,
                        message: "Booking cancelled successfully!"
                    });
                }
            );
        }
    );
});


module.exports = router;