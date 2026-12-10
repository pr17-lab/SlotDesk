import { expect, it } from 'vitest';
import { phoneIsComplete, phoneKey } from '../src/phone';

it.each([
  '9876543210',
  '98765 43210',
  '098765-43210',
  '+91 98765 43210',
  '+91 (98765) 43210',
  '919876543210',
  ' 98765 43210 ',
])('calls %s a complete number', (typed) => {
  expect(phoneIsComplete(typed)).toBe(true);
});

it.each([
  ['nothing', ''],
  ['spaces only', '   '],
  ['9 digits', '98765 4321'],
  ['10 digits starting with 0', '0987654321'],
  ['11 digits not starting with 0', '19876543210'],
  ['11 digits starting with 00', '00876543210'],
  ['12 digits not starting with 91', '449876543210'],
  ['91 then a 0', '910876543210'],
  ['a + and another country', '+44 98765 43210'],
  ['13 digits', '9198765432101'],
  ['letters', '98765abcde'],
  ['more than 20 characters', '98765 43210 98765 43210'],
])('does not call %s a complete number', (_label, typed) => {
  expect(phoneIsComplete(typed)).toBe(false);
});

it('turns every way of typing one number into the same key', () => {
  for (const typed of [
    '98765 43210',
    '098765-43210',
    '+91 (98765) 43210',
    '919876543210',
  ]) {
    expect(phoneKey(typed)).toBe('9876543210');
  }
});
