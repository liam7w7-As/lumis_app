import { Router } from 'express';
import { isDeepStrictEqual } from 'node:util';
import type { RowDataPacket } from 'mysql2/promise';
import { ASSISTANT_HISTORY_LIMIT, type AssistantConversationContent, type AssistantRemoteThread } from '../contracts/assistantHistory';
import { pool } from '../db/pool';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { assistantHistoryWriteSchema } from '../lib/assistantHistory';
import type { AuthRequest } from '../middlewares/requireAuth';
import { ApiError } from '../middlewares/errorHandler';

const hydrate = (row: RowDataPacket): AssistantRemoteThread => ({
  ...JSON.parse(typeof row.content_json === 'string' ? row.content_json : JSON.stringify(row.content_json)) as AssistantConversationContent,
  revision: row.revision,
  updatedAt: new Date(row.updated_at).toISOString(),
});

export const assistantHistoryRouter = Router();
assistantHistoryRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    await assertAssistantBeta(req.userId!, req.businessId!);
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT content_json,revision,updated_at FROM assistant_conversations WHERE business_id=? AND user_id=? ORDER BY updated_at DESC,conversation_id LIMIT ?',
      [req.businessId, req.userId, ASSISTANT_HISTORY_LIMIT],
    );
    res.json({ threads: rows.map(hydrate) });
  } catch (error) { next(error); }
});

assistantHistoryRouter.put('/', async (req: AuthRequest, res, next) => {
  let connection;
  try {
    const { conversation, baseRevision } = assistantHistoryWriteSchema.parse(req.body);
    connection = await pool.getConnection();
    await connection.beginTransaction();
    // Lock the account even for a new conversation, so simultaneous creates cannot overwrite each other.
    await assertAssistantBeta(req.userId!, req.businessId!, connection, true);
    const identity = [req.businessId!, req.userId!, conversation.id];
    const [rows] = await connection.query<RowDataPacket[]>(
      'SELECT content_json,revision,updated_at FROM assistant_conversations WHERE business_id=? AND user_id=? AND conversation_id=? FOR UPDATE', identity,
    );
    const current = rows[0] ? hydrate(rows[0]) : undefined;
    if (current) {
      const { revision: _revision, updatedAt: _updatedAt, ...content } = current;
      if (isDeepStrictEqual(content, conversation)) {
        await connection.commit();
        res.json({ state: 'saved', thread: current });
        return;
      }
      if (baseRevision !== current.revision) {
        await connection.commit();
        res.json({ state: 'conflict', thread: current });
        return;
      }
    } else {
      if (baseRevision !== 0) throw new ApiError(409, 'El chat ya no está disponible. Conservamos la copia de este dispositivo.', 'ASSISTANT_HISTORY_MISSING');
      const [count] = await connection.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS total FROM assistant_conversations WHERE business_id=? AND user_id=?', [req.businessId, req.userId],
      );
      if (Number(count[0].total) >= 1000) throw new ApiError(409, 'Se alcanzó el límite de chats sincronizados.', 'ASSISTANT_HISTORY_LIMIT');
    }
    const revision = (current?.revision ?? 0) + 1;
    await connection.execute(
      'INSERT INTO assistant_conversations (business_id,user_id,conversation_id,revision,content_json) VALUES (?,?,?,?,?) ' +
      'ON DUPLICATE KEY UPDATE revision=VALUES(revision),content_json=VALUES(content_json),updated_at=CURRENT_TIMESTAMP(3)',
      [...identity, revision, JSON.stringify(conversation)],
    );
    const [saved] = await connection.query<RowDataPacket[]>(
      'SELECT content_json,revision,updated_at FROM assistant_conversations WHERE business_id=? AND user_id=? AND conversation_id=?', identity,
    );
    await connection.commit();
    res.json({ state: 'saved', thread: hydrate(saved[0]) });
  } catch (error) { await connection?.rollback().catch(() => {}); next(error); }
  finally { connection?.release(); }
});
