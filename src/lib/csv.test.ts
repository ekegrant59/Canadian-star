import { describe, expect, it } from 'vitest';
import { buildCsv, escapeCsvCell } from './csv';

describe('csv helpers', () => {
  it('formats plain values, nullish values, numbers, booleans, and dates', () => {
    expect(escapeCsvCell('fan@example.com')).toBe('fan@example.com');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(-7)).toBe('-7');
    expect(escapeCsvCell(true)).toBe('true');
    expect(escapeCsvCell(new Date('2026-11-02T16:38:24.000Z'))).toBe('2026-11-02T16:38:24.000Z');
  });

  it('quotes cells containing commas, quotes, or newlines per RFC 4180', () => {
    expect(escapeCsvCell('Smith, John')).toBe('"Smith, John"');
    expect(escapeCsvCell('The "Country" Band')).toBe('"The ""Country"" Band"');
    expect(escapeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
    expect(escapeCsvCell('Line 1\r\nLine 2')).toBe('"Line 1\r\nLine 2"');
  });

  it('neutralizes spreadsheet formula injection triggers on string values', () => {
    expect(escapeCsvCell('=HYPERLINK("https://evil.example","click")')).toBe(
      `"'=HYPERLINK(""https://evil.example"",""click"")"`,
    );
    expect(escapeCsvCell('+1+1')).toBe(`"'+1+1"`);
    expect(escapeCsvCell('-2+3')).toBe(`"'-2+3"`);
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe(`"'@SUM(A1:A2)"`);
    expect(escapeCsvCell('\t=cmd')).toBe(`"'\t=cmd"`);
    expect(escapeCsvCell('  =1+1')).toBe(`"'  =1+1"`);
  });

  it('leaves normal emails containing +, -, dots, and @ untouched', () => {
    expect(escapeCsvCell('john+vote@gmail.com')).toBe('john+vote@gmail.com');
    expect(escapeCsvCell('mary-jane.doe@hotmail.ca')).toBe('mary-jane.doe@hotmail.ca');
    expect(escapeCsvCell('00crazycanuck00@gmail.com')).toBe('00crazycanuck00@gmail.com');
  });

  it('builds RFC 4180 CSV with UTF-8 BOM, CRLF endings, and consistent column count', () => {
    const csv = buildCsv(
      ['Email', 'Voted For', 'Verified'],
      [
        ['fan@example.com', 'Céline & Co, Band', 'Yes'],
        ['mary-jane+tag@hotmail.ca', 'The "Maple" Leaf\nTrio', 'No'],
      ],
    );

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe(
      '\uFEFFEmail,Voted For,Verified\r\n' +
        'fan@example.com,"Céline & Co, Band",Yes\r\n' +
        'mary-jane+tag@hotmail.ca,"The ""Maple"" Leaf\nTrio",No\r\n',
    );

    const parsed = parseRfc4180(csv.slice(1));
    expect(parsed).toEqual([
      ['Email', 'Voted For', 'Verified'],
      ['fan@example.com', 'Céline & Co, Band', 'Yes'],
      ['mary-jane+tag@hotmail.ca', 'The "Maple" Leaf\nTrio', 'No'],
    ]);
  });
});

function parseRfc4180(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && input[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
