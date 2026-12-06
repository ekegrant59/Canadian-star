import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { auditLog } from '@/db/schema';
import { AuthorizationError, requireRoleOrThrow } from '@/lib/auth/guards';
import { getClientIp, hashIp } from '@/lib/crypto';
import { buildCsv } from '@/lib/csv';
import { getAdminVoterExportRows } from '@/server/queries/admin';

const CSV_HEADERS = [
  'Email',
  'Verified',
  'Status',
  'Marketing Opt-In',
  'Voted For',
  'Round',
  'Verified At',
  'Created At',
] as const;

export async function POST(request: Request) {
  let admin;
  try {
    admin = await requireRoleOrThrow('admin');
  } catch (error) {
    if (error instanceof AuthorizationError && error.code === 'forbidden') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const voters = await getAdminVoterExportRows();
    const verifiedCount = voters.filter((voter) => voter.verified).length;
    const marketingOptInCount = voters.filter((voter) => voter.marketingOptIn).length;

    // Audit every voter PII export before sending bytes. Record only aggregate
    // counts so voter emails never enter the audit log.
    await db.insert(auditLog).values({
      id: randomUUID(),
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'votes.export_csv',
      entityType: 'votes',
      entityId: null,
      before: null,
      after: {
        rowCount: voters.length,
        verifiedCount,
        marketingOptInCount,
      },
      ipHash: hashIp(getClientIp(request.headers)),
    });

    const csv = buildCsv(
      CSV_HEADERS,
      voters.map((voter) => [
        voter.email,
        voter.verified ? 'Yes' : 'No',
        voter.status,
        voter.marketingOptIn ? 'Yes' : 'No',
        voter.votedFor,
        voter.round,
        voter.verifiedAt ?? '',
        voter.createdAt,
      ]),
    );

    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `canadian_star_voters_${dateStamp}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[admin] voter CSV export failed', error);
    return NextResponse.json({ error: 'Could not export voter list.' }, { status: 500 });
  }
}
