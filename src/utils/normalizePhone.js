// Shared phone normalizer - Store always as 10-digit.
// Used by User.phone and Student.guardianPhone.
// Strips spaces / dashes, then strips +91 / 91 prefix.
// ' +91 98765 43210 ' -> '9876543210'
// '919876543210' -> '9876543210'
// '9876543210' -> '9876543210' (unchanged)
const normalizePhone = (phone) => {
  if (!phone) return phone;
  let p = phone.replace(/[\s-]/g, '');
  if (p.startsWith('+91')) p = p.slice(3);
  if (p.startsWith('91') && p.length === 12) p = p.slice(2);
  return p;
};

module.exports = { normalizePhone };
