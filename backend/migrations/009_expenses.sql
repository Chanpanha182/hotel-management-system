-- Running costs of the guesthouse (electricity, water, repairs ...), so the
-- owner can see profit = paid revenue - expenses for each month.
CREATE TABLE IF NOT EXISTS expenses (
    id INT NOT NULL AUTO_INCREMENT,
    expense_date DATE NOT NULL,
    category ENUM(
        'electricity', 'water', 'maintenance', 'internet',
        'salary', 'supplies', 'other'
    ) NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    note VARCHAR(255) NULL,
    created_by INT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    KEY expense_date (expense_date),
    CONSTRAINT expenses_user_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT expenses_amount_positive CHECK (amount > 0)
);
