import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireRoleOrThrowMock = vi.fn();
const getAdminVoterExportRowsMock = vi.fn();
const insertValuesMock = vi.fn();
const insertMock = vi.fn(() => ({ values: insertValuesMock }));

vi.mock('@/lib/auth/guards', () => {
  class AuthorizationError extends Error {
    constructor(public readonly code: 'unauthenticated' | 'forbidden') {
      super(code);
      this.name = 'AuthorizationError';
    }
  }
  return {
    AuthorizationError,
    requireRoleOrThrow: requireRoleOrThrowMock,
  };
});

vi.mock('@/server/queries/admin', () => ({
  getAdminVoterExportRows: getAdminVoterExportRowsMock,
}));

vi.mock('@/db', () => ({
  db: {
    insert: insertMock,
  },
}));

vi.mock('@/lib/crypto', () => ({
  getClientIp: () => '203.0.113.10',
  hashIp: (ip: string) => `hashed:${ip}`,
}));

describe('POST /api/admin/voting/export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertValuesMock.mockResolvedValue(undefined);
  });

  it('returns 401 when unauthenticated and does not query or audit', async () => {
    const { AuthorizationError } = await import('@/lib/auth/guards');
    requireRoleOrThrowMock.mockRejectedValue(new AuthorizationError('unauthenticated'));

    const { POST } = await import('./route');
    const response = await POST(
      new Request('https://nextgreatcanadiancountrystar.com/api/admin/voting/export', {
        method: 'POST',
      }),
    );

    expect(response.status).toBe(401);
    expect(getAdminVoterExportRowsMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('returns 403 when authenticated user lacks admin role or 2FA', async () => {
    const { AuthorizationError } = await import('@/lib/auth/guards');
    requireRoleOrThrowMock.mockRejectedValue(new AuthorizationError('forbidden'));

    const { POST } = await import('./route');
    const response = await POST(
      new Request('https://nextgreatcanadiancountrystar.com/api/admin/voting/export', {
        method: 'POST',
      }),
    );

    expect(response.status).toBe(403);
    expect(getAdminVoterExportRowsMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('returns an escaped CSV download and writes an audit log without voter PII', async () => {
    requireRoleOrThrowMock.mockResolvedValue({
      id: 'admin-1',
      email: 'admin@example.com',
      emailCanonical: 'admin@example.com',
      name: 'Admin',
      role: 'admin',
      twoFactorEnabled: true,
      adminAccessLevel: 'super',
    });

    getAdminVoterExportRowsMock.mockResolvedValue([
      {
        email: 'fan1@example.com',
        verified: true,
        status: 'verified',
        marketingOptIn: true,
        votedFor: 'Maple Creek, Band',
        round: 'public_shortlist',
        verifiedAt: '2026-11-02T16:40:00.000Z',
        createdAt: '2026-11-02T16:38:00.000Z',
      },
      {
        email: 'fan2@example.com',
        verified: false,
        status: 'pending',
        marketingOptIn: false,
        votedFor: '=HYPERLINK("https://bad.example")',
        round: 'public_shortlist',
        verifiedAt: null,
        createdAt: '2026-11-03T12:00:00.000Z',
      },
    ]);

    const { POST } = await import('./route');
    const response = await POST(
      new Request('https://nextgreatcanadiancountrystar.com/api/admin/voting/export', {
        method: 'POST',
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="canadian_star_voters_\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers.get('Cache-Control')).toContain('no-store');

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

    const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body).toContain(
      'Email,Verified,Status,Marketing Opt-In,Voted For,Round,Verified At,Created At',
    );
    expect(body).toContain(
      'fan1@example.com,Yes,verified,Yes,"Maple Creek, Band",public_shortlist,2026-11-02T16:40:00.000Z,2026-11-02T16:38:00.000Z',
    );
    expect(body).toContain(
      `fan2@example.com,No,pending,No,"'=HYPERLINK(""https://bad.example"")",public_shortlist,,2026-11-03T12:00:00.000Z`,
    );

    expect(insertValuesMock).toHaveBeenCalledTimes(1);
    const auditEntry = insertValuesMock.mock.calls[0]?.[0];
    expect(auditEntry).toMatchObject({
      actorId: 'admin-1',
      actorEmail: 'admin@example.com',
      action: 'votes.export_csv',
      entityType: 'votes',
      entityId: null,
      before: null,
      after: {
        rowCount: 2,
        verifiedCount: 1,
        marketingOptInCount: 1,
      },
      ipHash: 'hashed:203.0.113.10',
    });
    expect(JSON.stringify(auditEntry)).not.toContain('fan1@example.com');
    expect(JSON.stringify(auditEntry)).not.toContain('fan2@example.com');
  });
});
