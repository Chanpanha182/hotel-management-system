const express = require("express");

const router = express.Router();

const db = require("../config/db");
const adminMiddleware = require("../middleware/adminMiddleware");
const { nowInCambodia, DATE_PATTERN } = require("../utils/stay");

const CATEGORIES = ["electricity", "water", "maintenance", "internet", "salary", "supplies", "other"];
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

// "2026-12" -> "2027-01"
function nextMonth(month) {
    const [y, m] = month.split("-").map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

// "2026-12", 6 -> ["2026-07", ..., "2026-12"]
function lastMonths(month, count) {
    const list = [month];
    let [y, m] = month.split("-").map(Number);
    while (list.length < count) {
        m -= 1;
        if (m === 0) {
            m = 12;
            y -= 1;
        }
        list.unshift(`${y}-${String(m).padStart(2, "0")}`);
    }
    return list;
}

function monthOrCurrent(value) {
    return MONTH_PATTERN.test(value || "") ? value : nowInCambodia().date.slice(0, 7);
}

// Check and clean an expense from the form; returns { error } or { values }
function readExpense(body) {
    const date = String(body.expense_date || "");
    const category = String(body.category || "");
    const amount = Math.round(Number(body.amount) * 100) / 100;
    const note = String(body.note || "").trim().slice(0, 255) || null;

    if (!DATE_PATTERN.test(date)) return { error: "Please choose the date." };
    if (!CATEGORIES.includes(category)) return { error: "Please choose a category." };
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        return { error: "Please enter an amount greater than 0." };
    }

    return { values: { date, category, amount, note } };
}


// GET /api/admin/expenses?month=YYYY-MM  — expenses of one month
router.get("/", adminMiddleware, async (req, res) => {
    const month = monthOrCurrent(req.query.month);

    try {
        const [rows] = await db.promise().query(
            `
            SELECT
                expenses.id,
                DATE_FORMAT(expenses.expense_date, '%Y-%m-%d') AS expense_date,
                expenses.category,
                expenses.amount,
                expenses.note,
                users.name AS created_by_name
            FROM expenses
            LEFT JOIN users ON users.id = expenses.created_by
            WHERE expenses.expense_date >= ? AND expenses.expense_date < ?
            ORDER BY expenses.expense_date DESC, expenses.id DESC
            `,
            [`${month}-01`, `${nextMonth(month)}-01`]
        );

        res.json({ success: true, month, data: rows });
    } catch (err) {
        console.error("Expense list error:", err);
        res.status(500).json({ success: false, message: "Failed to load expenses." });
    }
});


// GET /api/admin/expenses/summary?month=YYYY-MM&months=6
// Revenue, expenses and profit per month (same revenue rule as Reports:
// paid payments, by payment month), plus this month's costs by category.
router.get("/summary", adminMiddleware, async (req, res) => {
    const month = monthOrCurrent(req.query.month);
    const count = Math.min(Math.max(Number(req.query.months) || 6, 1), 24);
    const months = lastMonths(month, count);
    const from = `${months[0]}-01`;
    const to = `${nextMonth(month)}-01`;

    try {
        const [revenueRows] = await db.promise().query(
            `
            SELECT DATE_FORMAT(payment_date, '%Y-%m') AS month, SUM(amount) AS revenue
            FROM payments
            WHERE payment_status = 'paid' AND payment_date >= ? AND payment_date < ?
            GROUP BY DATE_FORMAT(payment_date, '%Y-%m')
            `,
            [`${from} 00:00:00`, `${to} 00:00:00`]
        );

        const [expenseRows] = await db.promise().query(
            `
            SELECT DATE_FORMAT(expense_date, '%Y-%m') AS month, SUM(amount) AS expenses
            FROM expenses
            WHERE expense_date >= ? AND expense_date < ?
            GROUP BY DATE_FORMAT(expense_date, '%Y-%m')
            `,
            [from, to]
        );

        const [categoryRows] = await db.promise().query(
            `
            SELECT category, SUM(amount) AS total
            FROM expenses
            WHERE expense_date >= ? AND expense_date < ?
            GROUP BY category
            ORDER BY total DESC
            `,
            [`${month}-01`, to]
        );

        const revenueBy = Object.fromEntries(revenueRows.map((r) => [r.month, Number(r.revenue)]));
        const expensesBy = Object.fromEntries(expenseRows.map((r) => [r.month, Number(r.expenses)]));

        const series = months.map((m) => {
            const revenue = revenueBy[m] || 0;
            const expenses = expensesBy[m] || 0;
            const profit = revenue - expenses;
            return {
                month: m,
                revenue,
                expenses,
                profit,
                // Profit margin = profit / revenue (none when there was no revenue)
                margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null
            };
        });

        res.json({
            success: true,
            month,
            current: series[series.length - 1],
            months: series,
            categories: categoryRows.map((r) => ({ category: r.category, total: Number(r.total) }))
        });
    } catch (err) {
        console.error("Expense summary error:", err);
        res.status(500).json({ success: false, message: "Failed to load the profit summary." });
    }
});


// POST /api/admin/expenses
router.post("/", adminMiddleware, async (req, res) => {
    const { error, values } = readExpense(req.body);
    if (error) return res.status(400).json({ success: false, message: error });

    try {
        const [result] = await db.promise().query(
            `
            INSERT INTO expenses (expense_date, category, amount, note, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            `,
            [values.date, values.category, values.amount, values.note, req.user.id, nowInCambodia().datetime]
        );

        res.status(201).json({ success: true, message: "Expense added.", id: result.insertId });
    } catch (err) {
        console.error("Expense add error:", err);
        res.status(500).json({ success: false, message: "Failed to add the expense." });
    }
});


// PUT /api/admin/expenses/:id
router.put("/:id", adminMiddleware, async (req, res) => {
    const { error, values } = readExpense(req.body);
    if (error) return res.status(400).json({ success: false, message: error });

    try {
        const [result] = await db.promise().query(
            "UPDATE expenses SET expense_date = ?, category = ?, amount = ?, note = ? WHERE id = ?",
            [values.date, values.category, values.amount, values.note, req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: "Expense not found." });
        }

        res.json({ success: true, message: "Expense updated." });
    } catch (err) {
        console.error("Expense update error:", err);
        res.status(500).json({ success: false, message: "Failed to update the expense." });
    }
});


// DELETE /api/admin/expenses/:id
router.delete("/:id", adminMiddleware, async (req, res) => {
    try {
        const [result] = await db.promise().query("DELETE FROM expenses WHERE id = ?", [req.params.id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: "Expense not found." });
        }

        res.json({ success: true, message: "Expense deleted." });
    } catch (err) {
        console.error("Expense delete error:", err);
        res.status(500).json({ success: false, message: "Failed to delete the expense." });
    }
});


module.exports = router;
