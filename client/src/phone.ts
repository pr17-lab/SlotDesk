// The phone number rules the booking dialog needs, copied from the server's
// phoneProblem (server/src/phone.ts). The server decides; this only says when
// a typed number is complete.

// True when the server would accept this number: Indian, in one of its three
// shapes (10 digits, 0 and 10 digits, 91 and 10 digits).
export function phoneIsComplete(typed: string): boolean {
  const text = typed.trim();
  if (text === '' || text.length > 20) return false;
  if (!/^[0-9 +\-()]+$/.test(text)) return false;
  const digits = text.replace(/\D/g, '');
  // A + means a country code follows, and it has to be India's.
  if (text.startsWith('+') && !digits.startsWith('91')) return false;
  if (digits.length === 10 && digits[0] !== '0') return true;
  if (digits.length === 11 && digits[0] === '0' && digits[1] !== '0') {
    return true;
  }
  return digits.length === 12 && digits.startsWith('91') && digits[2] !== '0';
}
