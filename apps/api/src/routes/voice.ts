import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { authenticateUser, type AuthRequest } from '../middlewares/requireAuth';
import { requireRecepcionUser, type RecepcionRequest } from '../lib/recepcionAuth';
import { assertAssistantBeta } from '../lib/assistantBeta';
import { resolveReceptionMembership } from '../lib/receptionModule';
import { ApiError } from '../middlewares/errorHandler';
import { decodeVoice, transcribeVoice, voiceInput, type VoiceInput, type VoiceTranscriber } from '../lib/voiceTranscription';

interface VoiceRequest extends AuthRequest, RecepcionRequest { voice?: VoiceInput }

export function createVoiceRouter(transcribe: VoiceTranscriber = transcribeVoice) {
  const router = Router();
  const requests = new Map<string, { start: number; count: number; running: boolean }>();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/transcribe', (req: VoiceRequest, res: Response, next: NextFunction) => {
    try { req.voice = voiceInput.parse(req.body); }
    catch (error) { next(error); return; }
    const authenticate = req.voice.source === 'reception_legacy' ? requireRecepcionUser : authenticateUser;
    void authenticate(req as Request, res, next);
  }, async (req: VoiceRequest, res, next) => {
    let usage: { start: number; count: number; running: boolean } | undefined;
    const controller = new AbortController();
    const disconnect = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', disconnect);
    try {
      const input = req.voice!;
      if (input.source === 'assistant') await assertAssistantBeta(req.userId!, req.businessId!);
      if (input.source === 'reception') {
        const membership = await resolveReceptionMembership(req.userId!, req.businessId!);
        if (membership.role === 'viewer') throw new ApiError(403, 'Tu permiso de Recepción es solo de consulta.');
      }
      if (input.source === 'reception_legacy' && !req.recepcionUser) throw new ApiError(401, 'Inicia sesión en Recepción.');
      decodeVoice(input);
      const identity = input.source === 'reception_legacy'
        ? 'legacy:' + req.recepcionUser!.businessId + ':' + req.recepcionUser!.id
        : 'lumis:' + req.businessId + ':' + req.userId;
      const now = Date.now();
      for (const [key, value] of requests) if (!value.running && now - value.start >= 60000) requests.delete(key);
      usage = requests.get(identity);
      if (usage?.running || (usage?.count ?? 0) >= 10 || !usage && requests.size >= 1000) {
        usage = undefined;
        throw new ApiError(429, 'Espera un momento antes de volver a dictar.', 'VOICE_LIMIT');
      }
      usage ??= { start: now, count: 0, running: false };
      usage.count++; usage.running = true; requests.set(identity, usage);
      const text = await transcribe(input, controller.signal);
      // Recheck a revoked beta or membership before returning an instruction.
      if (input.source === 'assistant') await assertAssistantBeta(req.userId!, req.businessId!);
      if (input.source === 'reception') await resolveReceptionMembership(req.userId!, req.businessId!);
      if (!controller.signal.aborted) res.json({ text });
    } catch (error) { if (!controller.signal.aborted) next(error); }
    finally { if (usage) usage.running = false; res.off('close', disconnect); }
  });
  return router;
}
