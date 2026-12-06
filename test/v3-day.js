'use strict';
// Test helper: local YYYY-MM-DD for a timestamp, the same way server.js names day logs.
const pad = (n) => String(n).padStart(2, '0');
module.exports = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
