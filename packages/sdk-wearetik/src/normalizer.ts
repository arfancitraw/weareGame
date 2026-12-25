import {
  WEARE_TIK_WS_ENVELOPE_TYPES,
  type NormalizedTrafficEvent,
  type NormalizerOptions,
  type WeareTikWsEnvelope,
  type WeareTikWsEnvelopeType,
} from './types';

const ENVELOPE_TYPE_SET = new Set<string>(WEARE_TIK_WS_ENVELOPE_TYPES);

export interface EventNormalizer {
  parseEnvelope(rawFrame: unknown): WeareTikWsEnvelope | null;
  normalizeEnvelope(envelope: WeareTikWsEnvelope): NormalizedTrafficEvent[];
  parseAndNormalize(rawFrame: unknown): NormalizedTrafficEvent[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

function asGiftId(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function extractCommand(text: string, prefix: string): string | undefined {
  const trimmed = text.trim();
  if (!prefix || !trimmed.startsWith(prefix)) {
    return undefined;
  }
  const body = trimmed.slice(prefix.length).trim();
  if (body.length === 0) {
    return undefined;
  }
  const firstToken = body.split(/\s+/)[0]?.toLowerCase();
  return firstToken && firstToken.length > 0 ? firstToken : undefined;
}

export function parseWsEnvelope(
  rawFrame: unknown,
  onDrop?: (reason: string, payload?: unknown) => void
): WeareTikWsEnvelope | null {
  let candidate: unknown = rawFrame;

  if (typeof rawFrame === 'string') {
    try {
      candidate = JSON.parse(rawFrame);
    } catch {
      onDrop?.('invalid_json', rawFrame);
      return null;
    }
  }

  if (!isPlainObject(candidate)) {
    onDrop?.('non_object_frame', rawFrame);
    return null;
  }

  const { type, timestampMs, correlationId, data } = candidate;

  if (typeof type !== 'string' || !ENVELOPE_TYPE_SET.has(type)) {
    onDrop?.('unknown_envelope_type', candidate);
    return null;
  }

  const validTimestamp = asFiniteNumber(timestampMs);
  if (validTimestamp === undefined) {
    onDrop?.('invalid_timestamp', candidate);
    return null;
  }

  const validCorrelationId = asNonEmptyString(correlationId);
  if (validCorrelationId === undefined) {
    onDrop?.('missing_correlation_id', candidate);
    return null;
  }

  if (data === undefined) {
    onDrop?.('missing_data', candidate);
    return null;
  }

  return {
    type: type as WeareTikWsEnvelopeType,
    timestampMs: validTimestamp,
    correlationId: validCorrelationId,
    data,
  };
}

export function normalizeEnvelopeToEvents(
  envelope: WeareTikWsEnvelope,
  options: NormalizerOptions = {}
): NormalizedTrafficEvent[] {
  const giftStreakMode = options.giftStreakMode ?? 'final_only';
  const commandPrefix = options.commandPrefix ?? '!';
  const defaultRoomId = options.defaultRoomId ?? 'default-room';
  const onDrop = options.onDrop;

  if (envelope.type !== 'event:raw') {
    return [];
  }

  if (!isPlainObject(envelope.data)) {
    onDrop?.('invalid_event_data', envelope.data);
    return [];
  }

  const payload = envelope.data;
  const rawKind = asNonEmptyString(payload.type) ?? asNonEmptyString(payload.eventType);
  if (!rawKind) {
    onDrop?.('missing_event_kind', payload);
    return [];
  }

  const eventId = asNonEmptyString(payload.eventId) ?? envelope.correlationId;
  const roomId = asNonEmptyString(payload.roomId) ?? defaultRoomId;
  const timestampMs = asFiniteNumber(payload.timestampMs) ?? envelope.timestampMs;

  if (rawKind === 'chat') {
    const uniqueId = asNonEmptyString(payload.uniqueId);
    const rawText =
      typeof payload.message === 'string'
        ? payload.message
        : typeof payload.text === 'string'
          ? payload.text
          : undefined;

    if (!uniqueId || rawText === undefined) {
      onDrop?.('invalid_chat_payload', payload);
      return [];
    }

    const nickname = asNonEmptyString(payload.nickname) ?? uniqueId;
    const avatarUrl = asNonEmptyString(payload.avatarUrl);
    const command = extractCommand(rawText, commandPrefix);

    return [
      {
        kind: 'spawn_player',
        eventId,
        roomId,
        timestampMs,
        uniqueId,
        nickname,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(command ? { command } : {}),
        rawText,
      },
    ];
  }

  if (rawKind === 'like') {
    const uniqueId = asNonEmptyString(payload.uniqueId);
    const likeCount = asFiniteNumber(payload.likeCount);

    if (!uniqueId || likeCount === undefined || likeCount <= 0) {
      onDrop?.('invalid_like_payload', payload);
      return [];
    }

    const totalLikes =
      asFiniteNumber(payload.totalLikes) ??
      asFiniteNumber(payload.totalLikeCount) ??
      likeCount;

    return [
      {
        kind: 'raw_like',
        eventId,
        roomId,
        timestampMs,
        uniqueId,
        likeCount,
        totalLikes,
      },
    ];
  }

  if (rawKind === 'gift') {
    const uniqueId = asNonEmptyString(payload.uniqueId);
    const giftId = asGiftId(payload.giftId);
    const giftName = asNonEmptyString(payload.giftName);
    const coinValue =
      asFiniteNumber(payload.coinValue) ?? asFiniteNumber(payload.diamondValue);
    const repeatCount = asFiniteNumber(payload.repeatCount);
    const repeatEnd = payload.repeatEnd;

    if (
      !uniqueId ||
      giftId === undefined ||
      !giftName ||
      coinValue === undefined ||
      coinValue < 0 ||
      repeatCount === undefined ||
      !Number.isInteger(repeatCount) ||
      repeatCount < 1 ||
      typeof repeatEnd !== 'boolean'
    ) {
      onDrop?.('invalid_gift_payload', payload);
      return [];
    }

    if (giftStreakMode === 'final_only' && !repeatEnd) {
      onDrop?.('gift_streak_in_progress', payload);
      return [];
    }

    const nickname = asNonEmptyString(payload.nickname) ?? uniqueId;

    return [
      {
        kind: 'arena_gift',
        eventId,
        roomId,
        timestampMs,
        uniqueId,
        nickname,
        giftId,
        giftName,
        coinValue,
        repeatCount,
        repeatEnd,
      },
    ];
  }

  onDrop?.('unsupported_event_kind', payload);
  return [];
}

export function createEventNormalizer(options: NormalizerOptions = {}): EventNormalizer {
  return {
    parseEnvelope(rawFrame: unknown): WeareTikWsEnvelope | null {
      return parseWsEnvelope(rawFrame, options.onDrop);
    },
    normalizeEnvelope(envelope: WeareTikWsEnvelope): NormalizedTrafficEvent[] {
      return normalizeEnvelopeToEvents(envelope, options);
    },
    parseAndNormalize(rawFrame: unknown): NormalizedTrafficEvent[] {
      const envelope = parseWsEnvelope(rawFrame, options.onDrop);
      if (!envelope) {
        return [];
      }
      return normalizeEnvelopeToEvents(envelope, options);
    },
  };
}
