import { describe, expect, it } from 'vitest';
import {
  maskAccountNumber,
  maskEmail,
  maskNationalId,
  maskPhone,
  sanitizeCsvCell,
  shortHash,
} from '../utils/masking';

describe('Masking & Sanitization Helpers', () => {
  it('masks national IDs showing only last 4 characters', () => {
    expect(maskNationalId('199012345678901234')).toBe('******1234');
    expect(maskNationalId('4821')).toBe('******');
    expect(maskNationalId(null)).toBe('**********');
  });

  it('masks account numbers preserving bank prefix and last 4 digits', () => {
    expect(maskAccountNumber('DZ580010000100000101')).toBe('DZ58 •••• •••• 0101');
    expect(maskAccountNumber('12345678')).toBe('•••• •••• 5678');
    expect(maskAccountNumber('')).toBe('•••• ••••');
  });

  it('masks emails preserving only first character and domain', () => {
    expect(maskEmail('amina.brahimi1@synthmail.test')).toBe('a***@synthmail.test');
    expect(maskEmail('invalid')).toBe('***@***');
  });

  it('masks phone numbers showing only last 4 digits', () => {
    expect(maskPhone('+213 551 23 45 67')).toBe('•••• •••• 4567');
    expect(maskPhone('123')).toBe('•••• ••••');
  });

  it('formats 12-hex hash prefixes and handles genesis null values', () => {
    expect(shortHash('abcdef1234567890fedcba', 12)).toBe('abcdef123456');
    expect(shortHash(null, 12, 'GENESIS')).toBe('GENESIS');
  });

  it('neutralizes CSV spreadsheet formula injection payloads', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(sanitizeCsvCell('+1234')).toBe("'+1234");
    expect(sanitizeCsvCell('-500')).toBe("'-500");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('hello, world')).toBe('"hello, world"');
    expect(sanitizeCsvCell('TX-000001')).toBe('TX-000001');
  });
});
