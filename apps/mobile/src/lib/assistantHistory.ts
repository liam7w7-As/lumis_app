import { openDatabaseAsync } from 'expo-sqlite';
import type { AssistantChatTurn } from '../../../api/src/contracts/assistantChat';
import type { AssistantBusinessResult, AssistantWrite } from './assistantBusiness';

export const ASSISTANT_HISTORY_LIMIT = 20;
export const ASSISTANT_TURN_LIMIT = 40;
export const ASSISTANT_CONTEXT_LIMIT = 7;

export type ConversationTurn = AssistantChatTurn & { attachmentLabel?: string; context?: string };
export type PendingAssistantWrite = { id: string; result: AssistantBusinessResult & { write: AssistantWrite } };
export type AssistantThread = { id: string; title: string; turns: ConversationTurn[]; pendingBusiness?: PendingAssistantWrite };
export type AssistantHistory = { activeId: string | null; threads: AssistantThread[] };

let database: ReturnType<typeof openDatabaseAsync> | undefined;
let pendingWrite = Promise.resolve();

function getDatabase() {
  database ??= (async () => {
    const db = await openDatabaseAsync('lumis-assistant.db');
    await db.execAsync('CREATE TABLE IF NOT EXISTS chat_history (scope TEXT PRIMARY KEY NOT NULL, history TEXT NOT NULL)');
    return db;
  })().catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function loadAssistantHistory(scope: string): Promise<AssistantHistory> {
  await pendingWrite;
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ history: string }>('SELECT history FROM chat_history WHERE scope = ?', scope);
  return row ? JSON.parse(row.history) as AssistantHistory : { activeId: null, threads: [] };
}

export function saveAssistantHistory(scope: string, history: AssistantHistory) {
  const write = pendingWrite.then(async () => {
    const db = await getDatabase();
    await db.runAsync(
      'INSERT INTO chat_history (scope, history) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET history = excluded.history',
      scope, JSON.stringify(history),
    );
  });
  pendingWrite = write.catch(() => {});
  return write;
}

export function updateAssistantThread(history: AssistantHistory, id: string, turns: ConversationTurn[]): AssistantHistory {
  const previous = history.threads.find(thread => thread.id === id);
  const first = turns.find(turn => turn.role === 'user');
  const title = previous?.title ?? (first?.text || 'Conversación').replace(/\s+/g, ' ').slice(0, 64);
  const thread = { ...previous, id, title, turns: turns.slice(-ASSISTANT_TURN_LIMIT) };
  const recent = [thread, ...history.threads.filter(item => item.id !== id)];
  return { activeId: id, threads: recent.filter((item, index) => index < ASSISTANT_HISTORY_LIMIT || !!item.pendingBusiness) };
}

export function setPendingAssistantWrite(history: AssistantHistory, threadId: string, pendingBusiness?: PendingAssistantWrite): AssistantHistory {
  return { ...history, threads: history.threads.map(thread => thread.id === threadId ? { ...thread, pendingBusiness } : thread) };
}
