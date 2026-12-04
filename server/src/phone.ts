import { z } from 'zod';

// Indian phone numbers only, for a business's contact phone and a customer's.
// The number is kept as typed; only its digits are checked.

const SHAPE_MESSAGE =
  'Enter a 10-digit Indian phone number. For a landline, include the area code.';

// What is wrong with the number, or null. One message, the first problem found.
export function phoneProblem(phone: string): string | null {
  const typed = phone.trim();
  if (typed === '') return 'Enter a phone number';
  if (typed.length > 20) {
    return 'This number is too long. Use at most 20 characters.';
  }
  if (!/^[0-9 +\-()]+$/.test(typed)) {
    return 'Use only numbers, spaces and + - ( )';
  }
  const digits = typed.replace(/\D/g, '');
  // A + means a country code follows, and it has to be India's.
  if (typed.startsWith('+') && !digits.startsWith('91')) return SHAPE_MESSAGE;
  // 98765 43210: a mobile number, or a landline's area code and number.
  if (digits.length === 10 && digits[0] !== '0') return null;
  // 098765 43210: the same with the 0 dialled inside India.
  if (digits.length === 11 && digits[0] === '0' && digits[1] !== '0') {
    return null;
  }
  // +91 98765 43210: the same with India's country code.
  if (digits.length === 12 && digits.startsWith('91') && digits[2] !== '0') {
    return null;
  }
  return SHAPE_MESSAGE;
}

// A missing or non-text value gets the same words as an empty one.
export const phoneSchema = z
  .string({ error: 'Enter a phone number' })
  .trim()
  .superRefine((phone, ctx) => {
    const problem = phoneProblem(phone);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  });
