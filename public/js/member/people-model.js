// People lookup (member app): small pure helpers, so a test can check them without a browser.

// A number to dial: digits and a leading +, so "(555) 123-4567 ext. 2" can't smuggle anything into the link. Too short to be a number gives ''.
export const dialable = (phone) => {
  const s = String(phone || '').trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length < 3) return '';
  return `${s.startsWith('+') ? '+' : ''}${digits}`;
};
export const telHref = (phone) => (dialable(phone) ? `tel:${dialable(phone)}` : '');
export const smsHref = (phone) => (dialable(phone) ? `sms:${dialable(phone)}` : '');
// Only an address shaped like one becomes a link; anything else is shown as plain text, never as a mailto.
export const mailHref = (email) => {
  const e = String(email || '').trim();
  return /^[^\s@,;<>"?&]+@[^\s@,;<>"?&]+\.[^\s@,;<>"?&]+$/.test(e) ? `mailto:${e}` : '';
};

// "Sam Rivera" (the nickname when there is one).
export const fullName = (p) => `${p.nickname || p.first_name || ''} ${p.last_name || ''}`.trim();
// A search worth sending: two or more characters once spaces are trimmed.
export const searchable = (q) => String(q || '').trim().length >= 2;
