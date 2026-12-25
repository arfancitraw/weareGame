import {
  WEARE_TIK_WS_ENVELOPE_TYPES,
  type NormalizedTrafficEvent,
  type NormalizerOptions,
  type WeareTikWsEnvelope,
  type WeareTikWsEnvelopeType,
} from './types.js';

const ENVELOPE_TYPE_SET = new Set<string>(WEARE_TIK_WS_ENVELOPE_TYPES);
const IGNORED_LIVE_EVENT_KINDS = new Set<string>(['follow', 'share', 'join', 'room_status']);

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

function asTimestampMs(timestampMsValue: unknown, isoTimestampValue: unknown): number | undefined {
  const num = asFiniteNumber(timestampMsValue);
  if (num !== undefined) {
    return num;
  }
  if (typeof isoTimestampValue === 'string' && isoTimestampValue.trim().length > 0) {
    const parsed = Date.parse(isoTimestampValue);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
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

  const { type, timestampMs, timestamp, correlationId, data } = candidate;

  if (typeof type !== 'string' || !ENVELOPE_TYPE_SET.has(type)) {
    onDrop?.('unknown_envelope_type', candidate);
    return null;
  }

  const validTimestamp = asTimestampMs(timestampMs, timestamp);
  if (validTimestamp === undefined) {
    onDrop?.('invalid_timestamp', candidate);
    return null;
  }

  if (data === undefined) {
    onDrop?.('missing_data', candidate);
    return null;
  }

  const dataRecord = isPlainObject(data) ? data : undefined;
  const validCorrelationId =
    asNonEmptyString(correlationId) ??
    asNonEmptyString(dataRecord?.eventId) ??
    asNonEmptyString(dataRecord?.sessionId) ??
    `env:${type}:${validTimestamp}`;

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

  // Support both native weareTik ("event") and legacy/internal ("event:raw").
  if (envelope.type !== 'event' && envelope.type !== 'event:raw') {
    return [];
  }

  if (!isPlainObject(envelope.data)) {
    onDrop?.('invalid_event_data', envelope.data);
    return [];
  }

  const data = envelope.data;
  const nestedUser = isPlainObject(data.user) ? data.user : undefined;
  const nestedPayload = isPlainObject(data.payload) ? data.payload : undefined;

  const rawKind =
    asNonEmptyString(data.type) ??
    asNonEmptyString(data.eventType) ??
    asNonEmptyString(data.event);
  if (!rawKind) {
    onDrop?.('missing_event_kind', data);
    return [];
  }

  if (IGNORED_LIVE_EVENT_KINDS.has(rawKind)) {
    return [];
  }

  const eventId = asNonEmptyString(data.eventId) ?? envelope.correlationId;
  const roomId =
    asNonEmptyString(data.roomId) ??
    asNonEmptyString(data.sessionId) ??
    defaultRoomId;
  const timestampMs =
    asTimestampMs(data.timestampMs, data.timestamp) ?? envelope.timestampMs;

  if (rawKind === 'chat') {
    const uniqueId =
      asNonEmptyString(nestedUser?.uniqueId) ?? asNonEmptyString(data.uniqueId);
    const rawText =
      typeof nestedPayload?.comment === 'string'
        ? nestedPayload.comment
        : typeof data.comment === 'string'
          ? data.comment
          : typeof data.message === 'string'
            ? data.message
            : typeof data.text === 'string'
              ? data.text
              : undefined;

    if (!uniqueId || rawText === undefined) {
      onDrop?.('invalid_chat_payload', data);
      return [];
    }

    const nickname =
      asNonEmptyString(nestedUser?.nickname) ??
      asNonEmptyString(data.nickname) ??
      uniqueId;
    const avatarUrl =
      asNonEmptyString(nestedUser?.avatarUrl) ?? asNonEmptyString(data.avatarUrl);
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
    const uniqueId =
      asNonEmptyString(nestedUser?.uniqueId) ?? asNonEmptyString(data.uniqueId);
    const likeCount =
      asFiniteNumber(nestedPayload?.likeCount) ?? asFiniteNumber(data.likeCount);

    if (!uniqueId || likeCount === undefined || likeCount <= 0) {
      onDrop?.('invalid_like_payload', data);
      return [];
    }

    const totalLikes =
      asFiniteNumber(nestedPayload?.totalLikes) ??
      asFiniteNumber(nestedPayload?.totalLikeCount) ??
      asFiniteNumber(data.totalLikes) ??
      asFiniteNumber(data.totalLikeCount) ??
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
    const uniqueId =
      asNonEmptyString(nestedUser?.uniqueId) ?? asNonEmptyString(data.uniqueId);
    const giftId = asGiftId(nestedPayload?.giftId ?? data.giftId);
    const giftName =
      asNonEmptyString(nestedPayload?.giftName) ?? asNonEmptyString(data.giftName);
    const coinValue =
      asFiniteNumber(nestedPayload?.diamondCount) ??
      asFiniteNumber(nestedPayload?.coinValue) ??
      asFiniteNumber(nestedPayload?.diamondValue) ??
      asFiniteNumber(data.diamondCount) ??
      asFiniteNumber(data.coinValue) ??
      asFiniteNumber(data.diamondValue);
    const repeatCount =
      asFiniteNumber(nestedPayload?.repeatCount) ?? asFiniteNumber(data.repeatCount);
    const repeatEnd =
      nestedPayload?.repeatEnd !== undefined ? nestedPayload.repeatEnd : data.repeatEnd;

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
      onDrop?.('invalid_gift_payload', data);
      return [];
    }

    if (giftStreakMode === 'final_only' && !repeatEnd) {
      onDrop?.('gift_streak_in_progress', data);
      return [];
    }

    const nickname =
      asNonEmptyString(nestedUser?.nickname) ??
      asNonEmptyString(data.nickname) ??
      uniqueId;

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

  onDrop?.('unsupported_event_kind', data);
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
