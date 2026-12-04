// The Indian phone rule, shared by the business's contact phone and the
// customer's phone.
import { describe, expect, it } from 'vitest';
import { phoneProblem } from '../src/phone.js';

const SHAPE =
  'Enter a 10-digit Indian phone number. For a landline, include the area code.';

describe('phoneProblem', () => {
  it.each([
    '9876543210',
    '98765 43210',
    '098765 43210',
    '+91 98765 43210',
    '91 9876543210',
    '011 2345 6789',
    '(011) 2345-6789',
    '  9876543210  ',
  ])('accepts "%s"', (phone) => {
    expect(phoneProblem(phone)).toBeNull();
  });

  it.each([
    '987654321',
    '0987654321',
    '98765432101',
    '+1 555 123 4567',
    '+0 98765 43210',
    '919876543210 1',
  ])('refuses "%s" for its shape', (phone) => {
    expect(phoneProblem(phone)).toBe(SHAPE);
  });

  it.each([
    ['', 'Enter a phone number'],
    ['   ', 'Enter a phone number'],
    [
      '+91 (98765) 43210-123',
      'This number is too long. Use at most 20 characters.',
    ],
    ['98765 abcde', 'Use only numbers, spaces and + - ( )'],
    ['98765.43210', 'Use only numbers, spaces and + - ( )'],
  ])('refuses "%s" with its own message', (phone, message) => {
    expect(phoneProblem(phone)).toBe(message);
  });
});
