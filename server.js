const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const db = require('./database');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigin = process.env.ALLOWED_ORIGIN || false;
app.use(cors(allowedOrigin ? { origin: allowedOrigin } : undefined));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: allowedOrigin || false } });

app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'infinity-gaming-erp', uptime: Math.round(process.uptime()) });
});

function requireAdmin(req, res, next) {
    if (!isProduction) return next();
    if (!process.env.ADMIN_API_KEY || req.get('x-admin-key') !== process.env.ADMIN_API_KEY) {
        return res.status(401).json({ error: 'Admin authentication required' });
    }
    next();
}

function getCapacityCounts() {
    const stations = db.getStations();
    const pcFree = stations.filter(s => s.type === 'PC' && s.status === 'available').length;
    const ps5Free = stations.filter(s => s.type === 'PS5' && s.status === 'available').length;
    return { pcFree, ps5Free };
}

function hhmmToMinutes(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + (m || 0);
}

function parseTimeSlotToMinutes(timeStr) {
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) throw new Error('Invalid time slot format');
    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const meridiem = match[3].toUpperCase();
    if (meridiem === 'PM' && hours !== 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    return hours * 60 + minutes;
}

function localDateString(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function validateBooking(body) {
    const bookingDate = body.bookingDate;
    const timeSlot = body.timeSlot;
    const durationHours = parseInt(body.durationHours, 10);
    const groupQuantity = parseInt(body.groupQuantity, 10);
    if (!['PC', 'PS5'].includes(body.platform)) throw new Error('Platform must be PC or PS5.');
    if (!Number.isInteger(groupQuantity) || groupQuantity <= 0 || groupQuantity > 20) {
        throw new Error('Group size must be between 1 and 20.');
    }
    if (!body.customerName || String(body.customerName).trim().length < 2) {
        throw new Error('Customer name is required.');
    }

    if (!bookingDate || !timeSlot) {
        throw new Error('Booking date and time slot are required');
    }

    const todayStr = localDateString();
    if (bookingDate < todayStr) {
        throw new Error('Past dates are not allowed. Please select today or a future date.');
    }

    if (!Number.isInteger(durationHours) || durationHours <= 0) {
        throw new Error('Duration must be a positive whole number of hours.');
    }

    const { open, close } = db.getOperatingHours();
    const openMin = hhmmToMinutes(open);
    const closeMin = hhmmToMinutes(close);
    const startMin = parseTimeSlotToMinutes(timeSlot);

    if (startMin < openMin || startMin >= closeMin) {
        throw new Error(`Time slot must be within operating hours (${open} – ${close}).`);
    }

    const endMin = startMin + durationHours * 60;
    if (endMin > closeMin) {
        const maxHours = Math.floor((closeMin - startMin) / 60);
        throw new Error(
            `This duration exceeds closing time (${close}). Maximum allowed from ${timeSlot}: ${maxHours} hour(s).`
        );
    }

    if (bookingDate === todayStr) {
        const now = new Date();
        const nowMin = now.getHours() * 60 + now.getMinutes();
        if (startMin < nowMin) {
            throw new Error('Cannot book a time slot that has already passed today.');
        }
    }

    const requestedEnd = startMin + durationHours * 60;
    const overlappingPlayers = db.getBookings().reduce((total, booking) => {
        if (booking.status === 'Cancelled' || booking.booking_date !== bookingDate || booking.platform !== body.platform) return total;
        const existingStart = parseTimeSlotToMinutes(booking.time_slot);
        const existingEnd = existingStart + Number(booking.duration_hours) * 60;
        return total + (startMin < existingEnd && requestedEnd > existingStart ? Number(booking.group_quantity) : 0);
    }, 0);
    const platformCapacity = db.getStations().filter(s => s.type === body.platform).length;
    if (overlappingPlayers + groupQuantity > platformCapacity) {
        throw new Error(`Not enough ${body.platform} capacity for that time. ${platformCapacity - overlappingPlayers} station(s) remain.`);
    }

    const maxOperatingHours = Math.ceil((closeMin - openMin) / 60);
    if (durationHours > maxOperatingHours) {
        throw new Error(`Duration cannot exceed ${maxOperatingHours} hours within operating hours.`);
    }

    return true;
}

function emitRevenueUpdate() {
    io.emit('revenue:update', db.getRevenueAnalytics());
}

function processBookingCreate(bookingData) {
    validateBooking(bookingData);
    const booking = db.createBooking(bookingData);
    db.recordRevenue(
        'booking',
        bookingData.totalPrice,
        bookingData.bookingId,
        `Advance booking ${bookingData.bookingId}`
    );
    emitRevenueUpdate();
    io.emit('traffic:update', db.getDailyTrafficSummary());
    return booking;
}

function cancelBooking(bookingId, reason) {
    const booking = db.getBookingById(bookingId);
    if (!booking) throw new Error('Booking not found');
    db.updateBookingStatus(bookingId, 'Cancelled');
    db.removeRevenue('booking', bookingId);
    io.emit('bookings:update', db.getBookings());
    io.emit('traffic:update', db.getDailyTrafficSummary());
    io.emit('capacity:update', getCapacityCounts());
    io.emit('booking:cancelled', { bookingId, customerName: booking.customer_name, reason: reason || 'Cancelled' });
    return booking;
}

function checkInBooking(bookingId) {
    const booking = db.getBookingById(bookingId);
    if (!booking) throw new Error('Booking not found');
    if (booking.status === 'Cancelled' || booking.status === 'Checked In') throw new Error(`Booking is already ${booking.status.toLowerCase()}.`);
    const available = db.getStations().filter(s => s.type === booking.platform && s.status === 'available');
    if (available.length < booking.group_quantity) throw new Error(`Not enough available ${booking.platform} stations`);
    const assigned = [];
    const now = Date.now();
    for (let i = 0; i < booking.group_quantity; i++) {
        const st = available[i];
        st.status = 'active'; st.customer = booking.customer_name + (booking.group_quantity > 1 ? ' (Group)' : '');
        st.durationHrs = booking.duration_hours; st.endTime = now + booking.duration_hours * 60 * 60 * 1000; st.isPrepaid = true;
        db.updateStation(st); assigned.push(st.name);
    }
    db.updateBookingStatus(bookingId, 'Checked In');
    io.emit('bookings:update', db.getBookings()); io.emit('stations:update', db.getStations()); io.emit('capacity:update', getCapacityCounts());
    return { booking, assigned };
}

// REST API Endpoints
app.get('/api/stations', (req, res) => {
    res.json(db.getStations());
});

app.get('/api/bookings', (req, res) => {
    res.json(db.getBookings());
});

app.get('/api/bookings/traffic', (req, res) => {
    res.json(db.getDailyTrafficSummary());
});

app.post('/api/bookings', (req, res) => {
    try {
        const booking = processBookingCreate(req.body);
        io.emit('booking:new', booking);
        io.emit('bookings:update', db.getBookings());
        io.emit('capacity:update', getCapacityCounts());
        res.json({ success: true, booking });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/bookings/:id/cancel', requireAdmin, (req, res) => {
    try { cancelBooking(req.params.id, req.body?.reason); res.json({ success: true, bookingId: req.params.id }); }
    catch (err) { res.status(err.message === 'Booking not found' ? 404 : 400).json({ error: err.message }); }
});

app.get('/api/operating-hours', (req, res) => {
    res.json(db.getOperatingHours());
});

app.get('/api/revenue/analytics', (req, res) => {
    res.json(db.getRevenueAnalytics());
});

app.post('/api/bookings/:id/checkin', requireAdmin, (req, res) => {
    try { const result = checkInBooking(req.params.id); res.json({ success: true, assigned: result.assigned }); }
    catch (err) { res.status(err.message === 'Booking not found' ? 404 : 400).json({ error: err.message }); }
});

app.get('/api/rates', (req, res) => {
    res.json(db.getRates());
});

app.post('/api/rates', requireAdmin, (req, res) => {
    const { platform, rate } = req.body;
    const numericRate = Number(rate);
    if (!['PC', 'PS5'].includes(platform) || !Number.isFinite(numericRate) || numericRate <= 0 || numericRate > 100000) {
        return res.status(400).json({ error: 'Platform and a valid rate between 1 and 100000 are required' });
    }
    const updatedRates = db.updateRate(platform, numericRate);
    io.emit('rates:update', updatedRates);
    res.json({ success: true, rates: updatedRates });
});

// Timer Loop for Station Expirations / Warnings
setInterval(() => {
    const stations = db.getStations();
    let updated = false;
    const now = Date.now();

    for (const st of stations) {
        if (st.status !== 'available' && st.status !== 'maintenance' && st.endTime) {
            const remaining = Math.max(0, Math.floor((st.endTime - now) / 1000));
            if (remaining <= 0) {
                if (st.status !== 'expired') {
                    st.status = 'expired';
                    db.updateStation(st);
                    updated = true;
                    io.emit('station:expired', { stationId: st.id, name: st.name });
                }
            } else if (remaining <= 300 && st.status === 'active') {
                st.status = 'warning';
                db.updateStation(st);
                updated = true;
            }
        }
    }

    if (updated) {
        io.emit('stations:update', db.getStations());
        io.emit('capacity:update', getCapacityCounts());
    }
}, 5000);

// Socket.io Handlers
io.use((socket, next) => {
    socket.data.isAdmin = !isProduction || socket.handshake.auth?.adminKey === process.env.ADMIN_API_KEY;
    if (!isProduction) return next();
    const publicEvents = new Set(['booking:create']);
    socket.use(([event], proceed) => {
        const adminKey = socket.handshake.auth?.adminKey;
        if (publicEvents.has(event) || (process.env.ADMIN_API_KEY && adminKey === process.env.ADMIN_API_KEY)) return proceed();
        proceed(new Error('Admin authentication required'));
    });
    next();
});
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    // Initial state push
    socket.emit('init', {
        stations: db.getStations(),
        bookings: db.getBookings(),
        rates: db.getRates(),
        capacity: getCapacityCounts(),
        operatingHours: db.getOperatingHours(),
        revenue: db.getRevenueAnalytics(),
        traffic: db.getDailyTrafficSummary()
    });

    socket.on('booking:create', (bookingData, ack) => {
        try {
            const booking = processBookingCreate(bookingData);
            io.emit('booking:new', booking);
            io.emit('bookings:update', db.getBookings());
            io.emit('capacity:update', getCapacityCounts());
            if (typeof ack === 'function') ack({ ok: true, booking });
        } catch (err) {
            if (typeof ack === 'function') ack({ ok: false, error: err.message });
            else socket.emit('error', err.message);
        }
    });

    socket.on('booking:cancel', ({ bookingId, reason }, ack) => {
        try { cancelBooking(bookingId, reason); if (typeof ack === 'function') ack({ ok: true, bookingId }); }
        catch (err) { if (typeof ack === 'function') ack({ ok: false, error: err.message }); }
    });

    socket.on('station:walkin', ({ customerName, platform, durationHours, groupQuantity }) => {
        if (!['PC', 'PS5'].includes(platform) || !String(customerName || '').trim()) return socket.emit('error', 'Valid customer name and platform are required');
        const stations = db.getStations();
        const available = stations.filter(s => s.type === platform && s.status === 'available');
        const qty = parseInt(groupQuantity) || 1;
        const dur = parseInt(durationHours) || 1;

        if (qty < 1 || qty > 20 || dur < 1 || dur > 24) return socket.emit('error', 'Group size or duration is invalid');

        if (available.length < qty) {
            return socket.emit('error', `Not enough free ${platform} stations available! Requested: ${qty}, Free: ${available.length}`);
        }

        const assigned = [];
        const now = Date.now();
        for (let i = 0; i < qty; i++) {
            const st = available[i];
            st.status = 'active';
            st.customer = customerName + (qty > 1 ? ' (Group)' : '');
            st.durationHrs = dur;
            st.endTime = now + dur * 60 * 60 * 1000;
            st.isPrepaid = false;
            db.updateStation(st);
            assigned.push(st.name);
        }

        io.emit('stations:update', db.getStations());
        io.emit('capacity:update', getCapacityCounts());
        socket.emit('walkin:success', { assigned });
    });

    socket.on('station:checkin_booking', ({ bookingId }) => {
        try { const result = checkInBooking(bookingId); socket.emit('checkin:success', { bookingId, assigned: result.assigned, customerName: result.booking.customer_name }); }
        catch (err) { socket.emit('error', err.message); }
    });

    socket.on('station:extend', ({ stationId }) => {
        const stations = db.getStations();
        const st = stations.find(s => s.id === stationId);
        if (st && !['available', 'maintenance', 'expired'].includes(st.status)) {
            st.endTime = (st.endTime || Date.now()) + 60 * 60 * 1000;
            st.durationHrs = (st.durationHrs || 0) + 1;
            st.status = 'active';
            db.updateStation(st);
            io.emit('stations:update', db.getStations());
        }
    });

    socket.on('station:cancel', ({ stationId }) => {
        if (!socket.data.isAdmin) return socket.emit('error', 'Admin authentication required');
        const stations = db.getStations();
        const st = stations.find(s => s.id === stationId);
        if (st) {
            st.status = 'available';
            st.customer = null;
            st.endTime = null;
            st.durationHrs = 0;
            st.tab = [];
            st.isPrepaid = false;
            db.updateStation(st);
            io.emit('stations:update', db.getStations());
            io.emit('capacity:update', getCapacityCounts());
        }
    });

    socket.on('station:complete', ({ stationId }) => {
        if (!socket.data.isAdmin) return socket.emit('error', 'Admin authentication required');
        const stations = db.getStations();
        const st = stations.find(s => s.id === stationId);
        if (st) {
            const rates = db.getRates();
            const timeFee = (rates[st.type] || 100) * (st.durationHrs || 0);
            if (timeFee > 0 && !st.isPrepaid) {
                db.recordRevenue('session', timeFee, st.id, `Session bill ${st.name}`);
            }
            st.status = 'available';
            st.customer = null;
            st.endTime = null;
            st.durationHrs = 0;
            st.tab = [];
            st.isPrepaid = false;
            db.updateStation(st);
            io.emit('stations:update', db.getStations());
            io.emit('capacity:update', getCapacityCounts());
            emitRevenueUpdate();
        }
    });

    socket.on('station:add_snack', ({ stationId, name, price }) => {
        if (!String(name || '').trim() || !Number.isFinite(Number(price)) || Number(price) <= 0 || Number(price) > 100000) return socket.emit('error', 'Valid snack name and price are required');
        const stations = db.getStations();
        const st = stations.find(s => s.id === stationId);
        if (st && st.status !== 'available') {
            st.tab = st.tab || [];
            st.tab.push({ name, price });
            db.updateStation(st);
            db.recordRevenue('snack', price, st.id, `Snack: ${name} (${st.name})`);
            io.emit('stations:update', db.getStations());
            emitRevenueUpdate();
        }
    });

    socket.on('rates:update', ({ platform, rate }) => {
        if (!socket.data.isAdmin) return socket.emit('error', 'Admin authentication required');
        const numericRate = Number(rate);
        if (!['PC', 'PS5'].includes(platform) || !Number.isFinite(numericRate) || numericRate <= 0 || numericRate > 100000) return socket.emit('error', 'Invalid rate');
        const rates = db.updateRate(platform, numericRate);
        io.emit('rates:update', rates);
    });

    socket.on('station:toggle_maintenance', ({ stationId }) => {
        const stations = db.getStations();
        const st = stations.find(s => s.id === stationId);
        if (st) {
            st.status = st.status === 'maintenance' ? 'available' : 'maintenance';
            db.updateStation(st);
            io.emit('stations:update', db.getStations());
            io.emit('capacity:update', getCapacityCounts());
        }
    });

    socket.on('station:add_new', ({ type, name }) => {
        if (!['PC', 'PS5'].includes(type) || !String(name || '').trim() || String(name).length > 50) return socket.emit('error', 'Valid station type and name are required');
        const stations = db.getStations();
        const used = new Set(stations.filter(s => s.type === type).map(s => s.id));
        let n = 1;
        while (used.has(`${type}-${n}`)) n++;
        const newId = `${type}-${n}`;
        db.addStation(newId, type, name);
        io.emit('stations:update', db.getStations());
        io.emit('capacity:update', getCapacityCounts());
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
