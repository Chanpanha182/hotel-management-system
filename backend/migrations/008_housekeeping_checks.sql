-- Housekeeping checks: an independent record of which rooms were used.
-- If housekeeping reports a room as used but no guest was checked in to it,
-- the owner is alerted (a stay may have been sold without the system).

ALTER TABLE users
    MODIFY COLUMN role ENUM('customer', 'receptionist', 'housekeeping', 'admin') NOT NULL DEFAULT 'customer';

-- When staff really checked the guest in / out (Cambodia local time)
ALTER TABLE bookings
    ADD COLUMN checked_in_at DATETIME NULL AFTER end_at,
    ADD COLUMN checked_out_at DATETIME NULL AFTER checked_in_at;

UPDATE bookings
SET checked_in_at = start_at
WHERE booking_status IN ('checked_in', 'checked_out') AND checked_in_at IS NULL;

UPDATE bookings
SET checked_out_at = end_at
WHERE booking_status = 'checked_out' AND checked_out_at IS NULL;

CREATE TABLE IF NOT EXISTS housekeeping_logs (
    id INT NOT NULL AUTO_INCREMENT,
    room_id INT NOT NULL,
    user_id INT NOT NULL,
    -- cleaned = the room had been used; unused = checked, nobody used it
    kind ENUM('cleaned', 'unused') NOT NULL,
    booking_id INT NULL,
    suspicious TINYINT(1) NOT NULL DEFAULT 0,
    note VARCHAR(255) NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    KEY room_time (room_id, created_at),
    KEY suspicious_time (suspicious, created_at),
    CONSTRAINT housekeeping_logs_room_fk FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
    CONSTRAINT housekeeping_logs_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT housekeeping_logs_booking_fk FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE SET NULL
);
