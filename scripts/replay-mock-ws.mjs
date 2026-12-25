#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseArgs(argv) {
  const opts = {
    ws: 'ws://127.0.0.1:8080/ws',
    simulateUrl: '',
    fixture: null,
    paceMs: 50,
    repeat: 1,
    burstLikes: 0,
    likeStep: 1,
    giftCombo: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--gift-combo') {
      opts.giftCombo = true;
    } else if (arg === '--ws' && argv[i + 1]) {
      opts.ws = argv[++i];
    } else if (arg === '--simulate-url' && argv[i + 1]) {
      opts.simulateUrl = argv[++i];
    } else if (arg === '--fixture' && argv[i + 1]) {
      opts.fixture = argv[++i];
    } else if (arg === '--pace-ms' && argv[i + 1]) {
      opts.paceMs = Math.max(0, Number(argv[++i]) || 0);
    } else if (arg === '--repeat' && argv[i + 1]) {
      opts.repeat = Math.max(1, Math.floor(Number(argv[++i]) || 1));
    } else if (arg === '--burst-likes' && argv[i + 1]) {
      opts.burstLikes = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (arg === '--like-step' && argv[i + 1]) {
      opts.likeStep = Math.max(1, Math.floor(Number(argv[++i]) || 25));
    }
  }

  return opts;
}

function isLocalWsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'ws:' && ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isLocalHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' && ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function wrapLiveEnvelope(eventType, eventId, user, payload, sessionId = 'local-soak') {
  const iso = new Date().toISOString();
  return {
    type: 'event',
    timestamp: iso,
    data: {
      eventId,
      type: eventType,
      sessionId,
      timestamp: iso,
      source: 'replay',
      ...(user ? { user } : {}),
      payload,
    },
  };
}

function buildSyntheticEvents(burstLikes, likeStep, giftCombo) {
  const events = [];
  const baseUsers = ['arfan', 'bakso_king', 'bey_master', 'bandung_fc', 'nova_spin'];

  for (let i = 1; i <= 20; i += 1) {
    const base = baseUsers[(i - 1) % baseUsers.length];
    const uniqueId = `${base}_${i}`;
    events.push(
      wrapLiveEnvelope(
        'chat',
        `replay-chat-${i}`,
        { userId: `u-${i}`, uniqueId, nickname: `Blader ${i}` },
        { comment: i === 1 ? 'makan' : `!join ${uniqueId}` }
      )
    );
  }

  if (giftCombo) {
    for (let step = 1; step <= 3; step += 1) {
      events.push(
        wrapLiveEnvelope(
          'gift',
          `replay-gift-${step}`,
          { userId: 'u-vip', uniqueId: 'vip_donor', nickname: 'VIP Donor' },
          {
            giftId: '5655',
            giftName: 'Ice Crown',
            diamondCount: 25,
            repeatCount: step,
            repeatEnd: step === 3,
          }
        )
      );
    }
  } else {
    events.push(
      wrapLiveEnvelope(
        'gift',
        'replay-gift-1',
        { userId: 'u-vip', uniqueId: 'vip_donor', nickname: 'VIP Donor' },
        {
          giftId: '5655',
          giftName: 'Ice Crown',
          diamondCount: 25,
          repeatCount: 1,
          repeatEnd: false,
        }
      )
    );
    events.push(
      wrapLiveEnvelope(
        'gift',
        'replay-gift-2',
        { userId: 'u-vip', uniqueId: 'vip_donor', nickname: 'VIP Donor' },
        {
          giftId: '5655',
          giftName: 'Ice Crown',
          diamondCount: 25,
          repeatCount: 3,
          repeatEnd: true,
        }
      )
    );
  }

  const targetLikes = burstLikes > 0 ? burstLikes : 10;
  let remaining = targetLikes;
  let total = 0;
  let seq = 1;
  while (remaining > 0) {
    const count = Math.min(likeStep, remaining);
    remaining -= count;
    total += count;
    events.push(
      wrapLiveEnvelope(
        'like',
        `replay-like-${seq}`,
        { userId: `u-fan-${(seq % 7) + 1}`, uniqueId: `fan_${(seq % 7) + 1}`, nickname: `Fan ${(seq % 7) + 1}` },
        { likeCount: count, totalLikeCount: total }
      )
    );
    seq += 1;
  }

  return events;
}

function loadFixtureEvents(fixturePath, burstLikes, likeStep) {
  const raw = readFileSync(resolve(process.cwd(), fixturePath), 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const events = lines.map((line, idx) => {
    const parsed = JSON.parse(line);
    if (parsed && (parsed.type === 'event' || parsed.type === 'event:raw')) {
      return parsed;
    }
    if (parsed && parsed.type && parsed.payload) {
      return {
        type: 'event',
        timestamp: parsed.timestamp ?? new Date().toISOString(),
        data: {
          eventId: parsed.eventId ?? `fixture-${idx + 1}`,
          sessionId: parsed.sessionId ?? 'local-fixture',
          timestamp: parsed.timestamp ?? new Date().toISOString(),
          source: 'replay',
          ...parsed,
        },
      };
    }
    const eventType = parsed.event ?? parsed.kind ?? 'chat';
    return wrapLiveEnvelope(
      eventType,
      parsed.eventId ?? `fixture-${idx + 1}`,
      parsed.user ?? {
        userId: parsed.userId ?? `u-fx-${idx + 1}`,
        uniqueId: parsed.uniqueId ?? `viewer_${idx + 1}`,
        nickname: parsed.nickname ?? parsed.uniqueId ?? `Viewer ${idx + 1}`,
      },
      parsed.payload ?? parsed,
      parsed.roomId ?? 'local-fixture'
    );
  });

  if (burstLikes > 0) {
    let remaining = burstLikes;
    let total = 0;
    let seq = 1;
    while (remaining > 0) {
      const count = Math.min(likeStep, remaining);
      remaining -= count;
      total += count;
      events.push(
        wrapLiveEnvelope(
          'like',
          `burst-like-${seq}`,
          { userId: `u-b-${(seq % 8) + 1}`, uniqueId: `burst_${(seq % 8) + 1}`, nickname: `Burst ${(seq % 8) + 1}` },
          { likeCount: count, totalLikeCount: total }
        )
      );
      seq += 1;
    }
  }

  return events;
}

function printHelp() {
  console.log(`Usage: node scripts/replay-mock-ws.mjs [options]

Options:
  --ws <url>             Local WebSocket target (default: ws://127.0.0.1:8080/ws)
  --simulate-url <url>   Optional loopback HTTP simulate endpoint (e.g. weareTik /api/simulate)
  --fixture <path>       JSONL file containing weareTik LiveEvent or envelope records
  --pace-ms <ms>         Delay between events in milliseconds (default: 50)
  --repeat <n>           Number of times to replay fixture (default: 1)
  --burst-likes <n>      Append n rapid likes to test batching/shockwaves
  --like-step <n>        Likes per event frame when bursting (default: 1)
  --gift-combo           Emit 3-step gift streak (repeatEnd: false -> false -> true)
  --dry-run              Print JSON summary and sample frames without network I/O
  --help                 Show this help text`);
}

function delay(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.simulateUrl) {
    if (!isLocalHttpUrl(opts.simulateUrl)) {
      throw new Error(`Refusing non-loopback simulate URL "${opts.simulateUrl}". Use 127.0.0.1, localhost, or ::1.`);
    }
  } else if (!isLocalWsUrl(opts.ws)) {
    throw new Error(`Refusing non-local WebSocket target "${opts.ws}". Use 127.0.0.1, localhost, or ::1.`);
  }

  const baseEvents = opts.fixture
    ? loadFixtureEvents(opts.fixture, opts.burstLikes, opts.likeStep)
    : buildSyntheticEvents(opts.burstLikes, opts.likeStep, opts.giftCombo);

  const totalFrames = baseEvents.length * opts.repeat;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          ws: opts.ws,
          simulateUrl: opts.simulateUrl || null,
          repeat: opts.repeat,
          paceMs: opts.paceMs,
          burstLikes: opts.burstLikes,
          likeStep: opts.likeStep,
          giftCombo: opts.giftCombo,
          framesPerRepeat: baseEvents.length,
          totalFrames,
          sample: baseEvents.slice(0, 3),
        },
        null,
        2
      )
    );
    return;
  }

  if (opts.simulateUrl) {
    let sent = 0;
    for (let round = 0; round < opts.repeat; round += 1) {
      for (const ev of baseEvents) {
        const liveEvent = ev.data ?? ev;
        const body = {
          type: liveEvent.type,
          user: liveEvent.user,
          payload: liveEvent.payload,
        };
        const res = await fetch(opts.simulateUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          throw new Error(`Simulate endpoint returned ${res.status}`);
        }
        sent += 1;
        if (opts.paceMs > 0) {
          await delay(opts.paceMs);
        }
      }
    }
    console.log(`Replayed ${sent} events to ${opts.simulateUrl}.`);
    return;
  }

  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket is unavailable in this Node runtime. Run with Node 22+, --simulate-url, or --dry-run.');
  }

  const ws = new globalThis.WebSocket(opts.ws);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let sent = 0;
  for (let round = 0; round < opts.repeat; round += 1) {
    for (const ev of baseEvents) {
      const nowIso = new Date().toISOString();
      const frame = {
        ...ev,
        timestamp: nowIso,
        data: ev.data && typeof ev.data === 'object'
          ? {
              ...ev.data,
              timestamp: nowIso,
              eventId: `${ev.data.eventId ?? 'evt'}-r${round + 1}`,
            }
          : ev.data,
      };
      ws.send(JSON.stringify(frame));
      sent += 1;
      if (opts.paceMs > 0) {
        await delay(opts.paceMs);
      }
    }
  }

  ws.close(1000, 'replay_complete');
  console.log(`Replayed ${sent} frames to ${opts.ws}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
