import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');

describe('Supabase schema regression guards', () => {
  it('uses Unicode escapes rather than invalid UTF-8 byte escapes', () => {
    expect(schema).toContain("E'[\\u0001-\\u001F\\u007F-\\u009F]'");
    expect(schema).not.toContain("E'[\\x01-\\x1F\\x7F-\\x9F]'");
  });

  it('keeps the database message body fixed to 67', () => {
    expect(schema).toContain("check (body = '67')");
    expect(schema).toContain('if new.body is distinct from');
  });

  it('does not drop user tables or delete chat data', () => {
    const executableSql = schema.replace(/--[^\n]*/g, '');
    expect(executableSql).not.toMatch(/drop\s+table/i);
    expect(executableSql).not.toMatch(/delete\s+from/i);
  });

  it('publishes both shared tables and enables row-level security', () => {
    expect(schema).toContain('alter table public.messages enable row level security');
    expect(schema).toContain('alter table public.rooms enable row level security');
    expect(schema).toContain('alter publication supabase_realtime add table public.messages');
    expect(schema).toContain('alter publication supabase_realtime add table public.rooms');
  });
});
