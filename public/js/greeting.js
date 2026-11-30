// The dashboard greeting, from the hour (0-23) on this device's clock.
// 5:00-11:59 morning, 12:00-16:59 afternoon, 17:00-4:59 evening.
export function greetingForHour(hour) {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

// The first name for the greeting, or '' when the account has no name yet (its name is then the email address,
// which doesn't belong in a greeting).
export function greetingName(name) {
  const n = String(name || '').trim();
  return !n || n.includes('@') ? '' : n.split(/\s+/)[0];
}
