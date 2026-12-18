import { openDatabaseAsync } from 'expo-sqlite';
import type { AssistantChatTurn, AssistantTask } from '../../../api/src/contracts/assistantChat';
import type { AssistantBusinessResult, AssistantWrite } from './assistantBusiness';
import { ASSISTANT_HISTORY_LIMIT, ASSISTANT_TURN_LIMIT, ASSISTANT_MEMORY_LIMIT, type AssistantMemory,
  type AssistantConversationContent, type AssistantRemoteThread, type AssistantHistoryWrite, type AssistantHistoryResponse,
} from '../../../api/src/contracts/assistantHistory';
import { createSupplierCatalogId } from '../supplierCatalog/ids';
import type { AssistantWorkflow } from '../../../api/src/contracts/assistantWorkflow';

export { ASSISTANT_HISTORY_LIMIT, ASSISTANT_TURN_LIMIT };
export const ASSISTANT_CONTEXT_LIMIT = 7;
export type ConversationTurn = AssistantChatTurn & { attachmentLabel?: string; context?: string; photos?: import('./assistantPhotos').AssistantLocalPhoto[] };
export type PendingAssistantWrite = { id: string; result: AssistantBusinessResult & { write: AssistantWrite } };
export type AssistantThread = { id: string; title: string; turns: ConversationTurn[]; pendingBusiness?: PendingAssistantWrite;
  importLocal?: import('../assistantImport/AssistantImportReader').AssistantImportLocalFile; importOperationId?: string;
  photos?: import('./assistantPhotos').AssistantStoredPhotos;
  workflow?: AssistantWorkflow;
  memory?: AssistantMemory; changeId?: string; syncedChangeId?: string; syncedRevision?: number; updatedAt?: string };
export type AssistantAppearance = 'mascot' | 'icon';
export type AssistantHistory = { activeId: string | null; threads: AssistantThread[]; appearance?: AssistantAppearance };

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

async function readHistory(scope: string): Promise<AssistantHistory> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ history: string }>('SELECT history FROM chat_history WHERE scope = ?', scope);
  return row ? JSON.parse(row.history) as AssistantHistory : { activeId: null, threads: [] };
}

async function writeHistory(scope: string, history: AssistantHistory) {
  const db = await getDatabase();
  await db.runAsync(
    'INSERT INTO chat_history (scope, history) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET history = excluded.history',
    scope, JSON.stringify(history),
  );
}

export async function loadAssistantHistory(scope: string): Promise<AssistantHistory> {
  await pendingWrite;
  return readHistory(scope);
}

export function saveAssistantHistory(scope: string, history: AssistantHistory) {
  const write = pendingWrite.then(() => writeHistory(scope, history));
  pendingWrite = write.catch(() => {});
  return write;
}

function mutateSavedHistory(scope: string, mutate: (history: AssistantHistory) => AssistantHistory) {
  const write = pendingWrite.then(async () => {
    const history = mutate(await readHistory(scope));
    await writeHistory(scope, history);
    return history;
  });
  pendingWrite = write.then(() => {}, () => {});
  return write;
}

export const saveAssistantAppearance = (scope: string, appearance: AssistantAppearance) =>
  mutateSavedHistory(scope, history => ({ ...history, appearance }));

const excerpt = (turns: ConversationTurn[]) => turns.map(turn =>
  (turn.role === 'user' ? 'Usuario: ' : 'Lumis: ') + turn.text + (turn.context ? ' · ' + turn.context : '')).join('\n');

export function assistantConversationMemory(thread: AssistantThread | undefined, messages: ConversationTurn[]): AssistantMemory {
  // Bounded extracts of older turns; no extra model call, attachments or cross-chat memory.
  const summary = [thread?.memory?.summary, excerpt(messages.slice(0, -ASSISTANT_CONTEXT_LIMIT))].filter(Boolean).join('\n').slice(-ASSISTANT_MEMORY_LIMIT);
  return { ...thread?.memory, ...(summary ? { summary } : {}) };
}

export function assistantBusinessMemory(task: AssistantTask, result: AssistantBusinessResult): Partial<AssistantMemory> {
  if (task.kind === 'find_inventory' || task.kind === 'edit_inventory') return { lastResult: undefined, lastInventory: {
    source: task.inventory?.source ?? null, query: task.inventory?.query ?? task.query ?? null, message: result.message.slice(0, 350),
    status: result.write ? 'ready' : result.inventoryProducts?.length ? 'found' : result.inventoryProducts ? 'empty' : 'needs_input',
    products: (result.inventoryProducts ?? []).slice(0, 8).map(({ source, id, name }) => ({ source, id, name: name.slice(0, 150) })),
  } };
  if (task.kind !== 'find_products' && task.kind !== 'change_prices') return { lastResult: undefined, lastInventory: undefined };
  return { lastInventory: undefined, lastResult: {
    kind: task.kind, source: 'articles', query: task.query ?? null,
    status: result.write ? 'ready' : result.products?.length ? 'found' : result.products ? 'empty' : 'needs_input',
    message: result.message.slice(0, 350),
    products: (result.products ?? []).slice(0, 8).map(({ id, name, price }) => ({ id, name: name.slice(0, 150), price })),
  } };
}

export function updateAssistantThread(history: AssistantHistory, id: string, turns: ConversationTurn[], memory?: Partial<AssistantMemory>): AssistantHistory {
  const previous = history.threads.find(thread => thread.id === id);
  const first = turns.find(turn => turn.role === 'user');
  const title = previous?.title ?? (first?.text || 'Conversación').replace(/\s+/g, ' ').slice(0, 64);
  const summary = [previous?.memory?.summary, excerpt(turns.slice(0, -ASSISTANT_TURN_LIMIT))].filter(Boolean).join('\n').slice(-ASSISTANT_MEMORY_LIMIT);
  const thread: AssistantThread = { ...previous, id, title, turns: turns.slice(-ASSISTANT_TURN_LIMIT),
    changeId: createSupplierCatalogId(), updatedAt: new Date().toISOString(),
    memory: { ...previous?.memory, ...(summary ? { summary } : {}), ...memory } };
  const recent = [thread, ...history.threads.filter(item => item.id !== id)];
  return { ...history, activeId: id, threads: recent.filter((item, index) => index < ASSISTANT_HISTORY_LIMIT || !!item.pendingBusiness || !!item.workflow?.steps.length || !!item.memory?.productDraft && item.memory.productDraft.status !== 'saved') };
}

export function assistantConversationContent(thread: AssistantThread): AssistantConversationContent {
  return { id: thread.id, changeId: thread.changeId ?? thread.id, title: thread.title,
    turns: thread.turns.map(turn => ({ role: turn.role, text: turn.text.slice(0, 1000),
      ...(turn.context ? { context: turn.context.slice(0, 350) } : {}),
      ...(turn.attachmentLabel ? { attachmentLabel: turn.attachmentLabel.slice(0, 255) } : {}),
    })), memory: thread.memory ?? {} };
}

const fromRemote = (remote: AssistantRemoteThread): AssistantThread => {
  const { revision, ...content } = remote;
  return { ...content, syncedRevision: revision, syncedChangeId: remote.changeId };
};
const recentThreads = (threads: AssistantThread[]) => threads.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  .filter((thread, index) => index < ASSISTANT_HISTORY_LIMIT || thread.pendingBusiness || thread.workflow?.steps.length || thread.memory?.productDraft && thread.memory.productDraft.status !== 'saved' || !thread.syncedChangeId || thread.changeId !== thread.syncedChangeId);

export type AssistantHistoryTransport = {
  list(): Promise<{ threads: AssistantRemoteThread[] }>;
  save(body: AssistantHistoryWrite): Promise<AssistantHistoryResponse>;
};

export async function syncAssistantHistory(scope: string, transport: AssistantHistoryTransport, signal: AbortSignal): Promise<AssistantHistory> {
  const check = () => { if (signal.aborted) throw new Error('Sincronización cancelada.'); };
  const remote = await transport.list();
  check();
  const snapshot = await mutateSavedHistory(scope, current => {
    check();
    const threads = [...current.threads];
    for (const thread of remote.threads) {
      const index = threads.findIndex(local => local.id === thread.id);
      if (index < 0) threads.push(fromRemote(thread));
      else if (threads[index].syncedChangeId && threads[index].changeId === threads[index].syncedChangeId && thread.revision > (threads[index].syncedRevision ?? 0)) {
        const pending = threads[index].memory?.productDraft;
        threads[index] = { ...fromRemote(thread), pendingBusiness: threads[index].pendingBusiness, workflow: threads[index].workflow,
          ...(pending && ['saving','outcome_unknown'].includes(pending.status) ? { memory:{...thread.memory,productDraft:pending,lastExecution:threads[index].memory?.lastExecution} } : {}),
          photos: threads[index].photos,
          importLocal: threads[index].importLocal, importOperationId: threads[index].importOperationId };
      }
    }
    return { ...current, activeId: current.activeId ?? (!current.threads.length ? remote.threads[0]?.id ?? null : null), threads: recentThreads(threads) };
  });
  for (const local of snapshot.threads) {
    check();
    if (!local.turns.length || local.syncedChangeId && local.changeId === local.syncedChangeId) continue;
    const sent = assistantConversationContent(local);
    const result = await transport.save({ baseRevision: local.syncedRevision ?? 0, conversation: sent });
    check();
    await mutateSavedHistory(scope, current => {
      check();
      const latest = current.threads.find(thread => thread.id === local.id);
      if (!latest) return current;
      if (result.state === 'conflict') {
        // Keep both branches instead of overwriting another device's conversation.
        const copy = { ...latest, id: createSupplierCatalogId(), changeId: createSupplierCatalogId(),
          syncedRevision: 0, syncedChangeId: undefined, title: latest.title.slice(0, 44) + ' · copia local', updatedAt: new Date().toISOString() };
        return { ...current, activeId: current.activeId === local.id ? copy.id : current.activeId,
          threads: recentThreads([copy, fromRemote(result.thread), ...current.threads.filter(thread => thread.id !== local.id)]) };
      }
      return { ...current, threads: recentThreads(current.threads.map(thread => thread.id !== local.id ? thread : {
        ...thread, changeId: thread.changeId ?? sent.changeId, syncedRevision: result.thread.revision, syncedChangeId: sent.changeId,
      })) };
    });
  }
  check();
  return loadAssistantHistory(scope);
}

export function setPendingAssistantWrite(history: AssistantHistory, threadId: string, pendingBusiness?: PendingAssistantWrite): AssistantHistory {
  return { ...history, threads: history.threads.map(thread => thread.id === threadId ? { ...thread, pendingBusiness } : thread) };
}

export function setAssistantWorkflow(history: AssistantHistory, threadId: string, workflow?: AssistantWorkflow): AssistantHistory {
  return { ...history, threads: history.threads.map(thread => thread.id === threadId ? { ...thread, workflow } : thread) };
}
