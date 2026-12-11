const Database = require('better-sqlite3');
const path = require('path');
const db = new Database(process.env.GAMING_ZONE_DB || path.join(__dirname, 'gaming_center.db'));

// Initialize Schema
const initSchema = () => {
    try {
        const tableInfo = db.prepare("PRAGMA table_info(stations)").all();
        const hasCustomer = tableInfo.some(col => col.name === 'customer');
        const hasPrepaid = tableInfo.some(col => col.name === 'is_prepaid');
        if (tableInfo.length > 0 && !hasCustomer) {
            console.warn('Legacy stations schema detected; preserving data and skipping destructive migration.');
        } else if (!hasPrepaid && tableInfo.length > 0) {
            db.exec("ALTER TABLE stations ADD COLUMN is_prepaid INTEGER DEFAULT 0");
        }
    } catch (e) {
        console.error('Schema migration error:', e);
    }

    db.exec(`
        CREATE TABLE IF NOT EXISTS stations (
            id TEXT PRIMARY KEY,
            type TEXT CHECK(type IN ('PC', 'PS5')),
            name TEXT,
            status TEXT DEFAULT 'available',
            customer TEXT,
            end_time INTEGER,
            duration_hrs REAL DEFAULT 0,
            tab TEXT DEFAULT '[]',
            is_prepaid INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            booking_id TEXT UNIQUE,
            customer_name TEXT,
            mobile TEXT,
            platform TEXT,
            booking_date TEXT,
            time_slot TEXT,
            duration_hours INTEGER,
            group_quantity INTEGER,
            total_price REAL,
            status TEXT DEFAULT 'Pending Arrival',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS admin_settings (
            key TEXT PRIMARY KEY,
            value TEXT
        );

        CREATE TABLE IF NOT EXISTS revenue_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT CHECK(category IN ('session', 'snack', 'booking')),
            amount REAL NOT NULL,
            reference_id TEXT,
            description TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Seed Stations if empty
    const count = db.prepare('SELECT COUNT(*) as cnt FROM stations').get().cnt;
    if (count === 0) {
        const insertStmt = db.prepare('INSERT INTO stations (id, type, name, status, customer, end_time, duration_hrs, tab, is_prepaid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)');
        for (let i = 1; i <= 8; i++) {
            insertStmt.run(`PC-${i}`, 'PC', `PC #${i}`, 'available', null, null, 0, '[]');
        }
        for (let i = 1; i <= 4; i++) {
            insertStmt.run(`PS5-${i}`, 'PS5', `PS5 #${i}`, 'available', null, null, 0, '[]');
        }
    }

    // Seed Admin Settings if empty
    const settingsCount = db.prepare('SELECT COUNT(*) as cnt FROM admin_settings').get().cnt;
    if (settingsCount === 0) {
        const setStmt = db.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?)');
        setStmt.run('rates', JSON.stringify({ PC: 100, PS5: 150 }));
        setStmt.run('operatingHours', JSON.stringify({ open: '10:00', close: '23:00' }));
    }

    // Seed Initial Bookings if empty
    const bookingsCount = db.prepare('SELECT COUNT(*) as cnt FROM bookings').get().cnt;
    if (bookingsCount === 0) {
        const bookStmt = db.prepare('INSERT INTO bookings (booking_id, customer_name, mobile, platform, booking_date, time_slot, duration_hours, group_quantity, total_price, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        bookStmt.run('INF-98214', 'Karan Patel', '+91 98765 43210', 'PC', '2026-10-01', '05:00 PM', 2, 2, 400, 'Pending Arrival');
        bookStmt.run('INF-44120', 'Vikram R.', '+91 91234 56789', 'PS5', '2026-10-02', '02:00 PM', 3, 1, 450, 'Confirmed');
    }
};

initSchema();

function getStations() {
    const rows = db.prepare('SELECT * FROM stations').all();
    return rows.map(r => ({
        id: r.id,
        type: r.type,
        name: r.name,
        status: r.status,
        customer: r.customer,
        endTime: r.end_time,
        durationHrs: r.duration_hrs,
        tab: r.tab ? JSON.parse(r.tab) : [],
        isPrepaid: Boolean(r.is_prepaid)
    }));
}

function updateStation(st) {
    db.prepare(`
        UPDATE stations
        SET status = ?, customer = ?, end_time = ?, duration_hrs = ?, tab = ?, is_prepaid = ?
        WHERE id = ?
    `).run(st.status, st.customer || null, st.endTime || null, st.durationHrs || 0, JSON.stringify(st.tab || []), st.isPrepaid ? 1 : 0, st.id);
}

function addStation(id, type, name) {
    db.prepare(`
        INSERT INTO stations (id, type, name, status, customer, end_time, duration_hrs, tab, is_prepaid)
        VALUES (?, ?, ?, 'available', null, null, 0, '[]', 0)
    `).run(id, type, name);
}

function getBookings() {
    return db.prepare('SELECT * FROM bookings ORDER BY id DESC').all();
}

function createBooking(b) {
    const stmt = db.prepare(`
        INSERT INTO bookings (booking_id, customer_name, mobile, platform, booking_date, time_slot, duration_hours, group_quantity, total_price, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
        b.bookingId,
        b.customerName,
        b.mobile,
        b.platform,
        b.bookingDate,
        b.timeSlot,
        b.durationHours,
        b.groupQuantity,
        b.totalPrice,
        b.status || 'Pending Arrival'
    );
    return db.prepare('SELECT * FROM bookings WHERE id = ?').get(info.lastInsertRowid);
}

function updateBookingStatus(bookingId, status) {
    db.prepare('UPDATE bookings SET status = ? WHERE booking_id = ?').run(status, bookingId);
}

function getBookingById(bookingId) {
    return db.prepare('SELECT * FROM bookings WHERE booking_id = ?').get(bookingId);
}

function getRates() {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'rates'").get();
    return row ? JSON.parse(row.value) : { PC: 100, PS5: 150 };
}

function updateRate(platform, rate) {
    const rates = getRates();
    rates[platform] = Number(rate);
    db.prepare("INSERT OR REPLACE INTO admin_settings (key, value) VALUES ('rates', ?)").run(JSON.stringify(rates));
    return rates;
}

function getOperatingHours() {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'operatingHours'").get();
    return row ? JSON.parse(row.value) : { open: '10:00', close: '23:00' };
}

function recordRevenue(category, amount, referenceId, description) {
    const amt = Number(amount);
    if (!amt || amt <= 0) return null;
    const info = db.prepare(`
        INSERT INTO revenue_entries (category, amount, reference_id, description)
        VALUES (?, ?, ?, ?)
    `).run(category, amt, referenceId || null, description || null);
    return info.lastInsertRowid;
}

function removeRevenue(category, referenceId) {
    return db.prepare('DELETE FROM revenue_entries WHERE category = ? AND reference_id = ?').run(category, referenceId).changes;
}

function getRevenueAnalytics() {
    const monthly = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total
        FROM revenue_entries
        WHERE strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')
    `).get().total;

    const today = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total
        FROM revenue_entries
        WHERE date(created_at, 'localtime') = date('now', 'localtime')
    `).get().total;

    const byCategory = db.prepare(`
        SELECT category, COALESCE(SUM(amount), 0) AS total
        FROM revenue_entries
        WHERE strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')
        GROUP BY category
    `).all();

    const breakdown = { session: 0, snack: 0, booking: 0 };
    byCategory.forEach((row) => {
        breakdown[row.category] = row.total;
    });

    return {
        monthlyTotal: monthly,
        todayTotal: today,
        breakdown
    };
}

function getDailyTrafficSummary() {
    const rows = db.prepare(`
        SELECT booking_date, COUNT(*) as count, COALESCE(SUM(group_quantity), 0) as total_players
        FROM bookings
        WHERE status != 'Cancelled'
        GROUP BY booking_date
    `).all();
    const traffic = {};
    rows.forEach((row) => {
        traffic[row.booking_date] = {
            count: row.count,
            totalPlayers: row.total_players
        };
    });
    return traffic;
}

module.exports = {
    db,
    getStations,
    updateStation,
    addStation,
    getBookings,
    createBooking,
    updateBookingStatus,
    getBookingById,
    getRates,
    updateRate,
    getOperatingHours,
    recordRevenue,
    removeRevenue,
    getRevenueAnalytics,
    getDailyTrafficSummary
};
