-- Short stays (a few hours) next to overnight stays.
-- Every booking now has exact start/end times in Cambodia local time:
-- overnight = check-in 14:00 on the first day to check-out 12:00 on the last.

ALTER TABLE bookings
    ADD COLUMN stay_type ENUM('night', 'short') NOT NULL DEFAULT 'night' AFTER source,
    ADD COLUMN start_at DATETIME NULL AFTER check_out,
    ADD COLUMN end_at DATETIME NULL AFTER start_at;

UPDATE bookings
SET start_at = TIMESTAMP(check_in, '14:00:00'),
    end_at = TIMESTAMP(check_out, '12:00:00')
WHERE start_at IS NULL;

ALTER TABLE bookings
    MODIFY COLUMN start_at DATETIME NOT NULL,
    MODIFY COLUMN end_at DATETIME NOT NULL,
    ADD INDEX room_time (room_id, start_at, end_at);

-- Short-stay packages per room, e.g. [{"hours":3,"price":10}].
-- NULL = this room is not offered for short stays.
ALTER TABLE rooms
    ADD COLUMN short_stay_packages TEXT NULL AFTER price;

-- Placeholder prices for the demo; the owner changes them in Admin > Rooms
UPDATE rooms
SET short_stay_packages = '[{"hours":3,"price":10},{"hours":6,"price":15}]'
WHERE short_stay_packages IS NULL;
