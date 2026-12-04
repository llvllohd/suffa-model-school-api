const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizePhoneQuery = (value) => {
  const q = String(value || '').trim();
  if (!/^[\d\s+\-()]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length > 10 && digits.startsWith('91')) return digits.slice(2);
  return digits;
};

const buildTextSearch = (fields, search) => {
  const q = typeof search === 'string' ? search.trim() : '';
  if (!q) return null;
  const regex = new RegExp(escapeRegex(q), 'i');
  const phoneDigits = normalizePhoneQuery(q);
  const or = fields.map((field) => {
    if (field === 'phone' && phoneDigits) {
      return { phone: new RegExp(escapeRegex(phoneDigits), 'i') };
    }
    return { [field]: regex };
  });
  return { regex, or, phoneDigits };
};

module.exports = { escapeRegex, normalizePhoneQuery, buildTextSearch };
