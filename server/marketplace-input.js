// Shared strict input validation for marketplace and roommate routes.
function text(value, max, label, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string' || value.includes('\0') || value.trim().length > max || (required && !value.trim())) {
    throw new Error(`${label} must be ${required ? '1 to' : 'at most'} ${max} characters.`);
  }
  return value.trim() || null;
}
function cents(value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) return null;
  return Math.round(value * 100);
}
function filterCents(value, max) {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Invalid price filter.');
  const result = cents(Number(value), max);
  if (result === null) throw new Error('Invalid price filter.');
  return result;
}
function calendarDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) throw new Error('Pick a valid move-in date.');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Pick a valid move-in date.');
  return value;
}
function leaseLength(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isInteger(value) || value < 1 || value > 24) throw new Error('Lease length must be 1 to 24 months.');
  return value;
}
function bodyObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
module.exports = { text, cents, filterCents, calendarDate, leaseLength, bodyObject };
