// utils/generatePassword.js
// Shared temp password generator - used by reset-password (and later student reset).
// Backend only for reset. For create, frontend generates and backend just hashes.
// Format: Name + symbol + number. e.g. Aisha@4821, 4821@Aisha
// Guaranteed >= 8 chars.

const crypto = require('crypto');

const SYMBOLS = ['@', '#', '-', '.', '_', '*'];

function cleanName(raw) {
  // First name only, strip spaces / special chars. "Mary Jane" -> "Mary"
  const first = (raw || '').trim().split(/\s+/)[0] || 'User';
  const cleaned = first.replace(/[^A-Za-z0-9]/g, '');
  return cleaned || 'User';
}

function generatePassword(name = '') {
  const base = cleanName(name);
  const symbol = SYMBOLS[crypto.randomInt(SYMBOLS.length)];
  // Pad short names so even 1-letter names pass validation: A -> Axx
  const paddedBase = base.length >= 3 ? base : (base + 'xxx').slice(0, 3);
  // Always 4 digits: 1000-9999
  const digits = String(crypto.randomInt(9000) + 1000);
  return crypto.randomInt(2) === 0
    ? `${paddedBase}${symbol}${digits}`
    : `${digits}${symbol}${paddedBase}`;
}

module.exports = { generatePassword };
