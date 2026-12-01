const express = require("express");
const router = express.Router();

const db = require("../config/db");
const {
    DATE_PATTERN,
    CLASH_SQL,
    CLEANING_MINUTES,
    nightRange,
    nowInCambodia,
    addMinutes,
    parsePackages,
    shortStartTimes
} = require("../utils/stay");

// Average star rating and number of visible reviews for each room
const RATING_COLUMNS = `
    (
        SELECT ROUND(AVG(reviews.rating), 1)
        FROM reviews
        WHERE reviews.room_id = rooms.id
        AND reviews.status = 'visible'
    ) AS avg_rating,
    (
        SELECT COUNT(*)
        FROM reviews
        WHERE reviews.room_id = rooms.id
        AND reviews.status = 'visible'
    ) AS review_count
`;

// Get all rooms
// Optional ?checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD adds an "available"
// flag to each room (false when a non-cancelled booking overlaps).
router.get("/", (req, res) => {
    const { checkIn, checkOut } = req.query;

    const hasDates =
        DATE_PATTERN.test(checkIn || "") &&
        DATE_PATTERN.test(checkOut || "") &&
        checkIn < checkOut;

    const sql = hasDates
        ? `
            SELECT
                rooms.*,
                ${RATING_COLUMNS},
                NOT EXISTS (
                    SELECT 1
                    FROM bookings
                    WHERE bookings.room_id = rooms.id
                    AND ${CLASH_SQL}
                ) AS available
            FROM rooms
            ORDER BY id DESC
        `
        : `SELECT rooms.*, ${RATING_COLUMNS} FROM rooms ORDER BY id DESC`;

    const range = hasDates ? nightRange(checkIn, checkOut) : null;
    const params = hasDates ? [range.end, range.start] : [];

    db.query(sql, params, (err, results) => {
        if (err) {
            console.error("Error fetching rooms:", err);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch rooms",
            });
        }

        res.json({
            success: true,
            data: results,
        });
    });
});

// Short-stay options for one room on one day:
// GET /api/rooms/:id/short-stay?date=YYYY-MM-DD
// -> packages plus, for each package, which start times are still free
router.get("/:id/short-stay", async (req, res) => {
    const { date } = req.query;
    const today = nowInCambodia();

    if (!DATE_PATTERN.test(date || "") || date < today.date) {
        return res.status(400).json({ success: false, message: "Please choose today or a later date." });
    }

    try {
        const [rooms] = await db.promise().query(
            "SELECT id, status, short_stay_packages FROM rooms WHERE id = ?",
            [req.params.id]
        );

        if (!rooms.length) {
            return res.status(404).json({ success: false, message: "Room not found" });
        }

        const packages = parsePackages(rooms[0].short_stay_packages);

        // Bookings that touch this day (the clash check adds the cleaning gap)
        const dayStart = `${date} 00:00:00`;
        const dayEnd = addMinutes(dayStart, 24 * 60);

        const [bookings] = await db.promise().query(
            `
            SELECT
                DATE_FORMAT(start_at, '%Y-%m-%d %H:%i:%s') AS start_at,
                DATE_FORMAT(end_at, '%Y-%m-%d %H:%i:%s') AS end_at
            FROM bookings
            WHERE room_id = ?
            AND ${CLASH_SQL}
            `,
            [req.params.id, dayEnd, dayStart]
        );

        // Same rule as CLASH_SQL, for one start/end pair
        const isFree = (start, end) =>
            !bookings.some(
                (b) => b.start_at < addMinutes(end, CLEANING_MINUTES) &&
                    addMinutes(b.end_at, CLEANING_MINUTES) > start
            );

        const maintenance = rooms[0].status === "maintenance";

        const options = packages.map((p) => ({
            ...p,
            slots: shortStartTimes(p.hours).map((time) => {
                const start = `${date} ${time}:00`;
                const end = addMinutes(start, p.hours * 60);
                const past = date === today.date && time <= today.time;
                return {
                    time,
                    end: end.slice(11, 16),
                    available: !maintenance && !past && isFree(start, end)
                };
            })
        }));

        res.json({ success: true, data: { date, packages: options } });
    } catch (err) {
        console.error("Error loading short stays:", err);
        res.status(500).json({ success: false, message: "Failed to load short-stay times" });
    }
});

// Get one room by ID
router.get("/:id", (req, res) => {
    const { id } = req.params;

    const sql = `SELECT rooms.*, ${RATING_COLUMNS} FROM rooms WHERE id = ?`;

    db.query(sql, [id], (err, results) => {
        if (err) {
            console.error("Error fetching room:", err);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch room",
            });
        }

        if (results.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Room not found",
            });
        }

        res.json({
            success: true,
            data: results[0],
        });
    });
});

module.exports = router;