// Infinity Gaming Shared Socket Client
const socket = typeof io !== 'undefined' ? io() : null;

if (socket) {
    socket.on('connect', () => {
        console.log('Connected to Infinity Gaming Backend Server via Socket.io');
    });

    socket.on('disconnect', () => {
        console.log('Disconnected from Infinity Gaming Backend Server');
    });
}

function formatLiveClockDate(d) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(d.getDate()).padStart(2, '0');
    return `${day} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function formatLiveClockTime(d) {
    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const seconds = String(d.getSeconds()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${ampm}`;
}

function tickLiveClock() {
    const elements = document.querySelectorAll('#liveClock');
    if (!elements || elements.length === 0) return;
    const now = new Date();
    const formatted = `${formatLiveClockTime(now)} | ${formatLiveClockDate(now)}`;
    elements.forEach(el => {
        el.textContent = formatted;
    });
}

function startLiveClock() {
    tickLiveClock();
    setInterval(tickLiveClock, 1000);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startLiveClock);
} else {
    startLiveClock();
}
