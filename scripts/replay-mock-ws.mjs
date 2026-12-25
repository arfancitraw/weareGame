#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const opts = {
    ws: 'ws://127.0.0.1:8080/ws',
    fixture: null,
    paceMs: 50,
    repeat: 1,
    burstLikes: 0,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--ws' && argv[i + 1]) {
      opts.ws = argv[++i];
    } else if (arg === '--fixture' && argv[i + 1]) {
      opts.fixture = argv[++i];
    } else if (arg === '--pace-ms' && argv[i + 1]) {
      opts.paceMs = Math.max(0, Number(argv[++i]) || 0);
    } else if (arg === '--repeat' && argv[i + 1]) {
      opts.repeat = Math.max(1, Math.floor(Number(argv[++i]) || 1));
    } else if (arg === '--burst-likes' && argv[i + 1]) {
      opts.burstLikes = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    }
  }

  return opts;
}

function isLocalWsUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'ws:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

function buildSyntheticEvents(burstLikes) {
  const events = [];
  const baseTs = Date.now();

  for (let i = 1; i <= 20; i += 1) {
    events.push({
      type: 'event:raw',
      timestampMs: baseTs + i * 20,
      correlationId: `replay-chat-${i}`,
      data: {
        type: 'chat',
        eventId: `replay-chat-${i}`,
        uniqueId: `blader_${i}`,
        nickname: `Blader ${i}`,
        message: '!join',
      },
    });
  }

  // Gift streak (repeatEnd: false -> true) to verify streak gating.
  events.push({
    type: 'event:raw',
    timestampMs: baseTs + 500,
    correlationId: 'replay-gift-1',
    data: {
      type: 'gift',
      eventId: 'replay-gift-1',
      uniqueId: 'vip_donor',
      nickname: 'VIP Donor',
      giftId: 201,
      giftName: 'Ice Crown',
      coinValue: 25,
      repeatCount: 1,
      repeatEnd: false,
    },
  });
  events.push({
    type: 'event:raw',
    timestampMs: baseTs + 750,
    correlationId: 'replay-gift-2',
    data: {
      type: 'gift',
      eventId: 'replay-gift-2',
      uniqueId: 'vip_donor',
      nickname: 'VIP Donor',
      giftId: 201,
      giftName: 'Ice Crown',
      coinValue: 25,
      repeatCount: 3,
      repeatEnd: true,
    },
  });

  const likeCount = burstLikes > 0 ? burstLikes : 10;
  for (let i = 1; i <= likeCount; i += 1) {
    events.push({
      type: 'event:raw',
      timestampMs: baseTs + 900 + i * 10,
      correlationId: `replay-like-${i}`,
      data: {
        type: 'like',
        eventId: `replay-like-${i}`,
        uniqueId: `fan_${(i % 5) + 1}`,
        likeCount: 5,
        totalLikes: i * 5,
      },
    });
  }

  return events;
}

function loadFixtureEvents(fixturePath, burstLikes) {
  const raw = readFileSync(resolve(process.cwd(), fixturePath), 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const events = lines.map((line) => JSON.parse(line));

  if (burstLikes > 0) {
    const baseTs = Date.now();
    for (let i = 1; i <= burstLikes; i += 1) {
      events.push({
        type: 'event:raw',
        timestampMs: baseTs + i * 5,
        correlationId: `burst-like-${i}`,
        data: {
          type: 'like',
          eventId: `burst-like-${i}`,
          uniqueId: `burst_${(i % 8) + 1}`,
          likeCount: 4,
          totalLikes: i * 4,
        },
      });
    }
  }

  return events;
}

function printHelp() {
  console.log(`Usage: node scripts/replay-mock-ws.mjs [options]

Options:
  --ws <url>          Local WebSocket target (default: ws://127.0.0.1:8080/ws)
  --fixture <path>    JSONL file containing weareTik event envelopes
  --pace-ms <ms>      Delay between events in milliseconds (default: 50)
  --repeat <n>        Number of times to replay fixture (default: 1)
  --burst-likes <n>   Append n rapid like events to test batching/shockwaves
  --dry-run           Print summary and sample frames without opening WebSocket
  --help              Show this help text`);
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

  if (!isLocalWsUrl(opts.ws)) {
    throw new Error(`Refusing non-local WebSocket target "${opts.ws}". Use 127.0.0.1 or localhost.`);
  }

  const baseEvents = opts.fixture
    ? loadFixtureEvents(opts.fixture, opts.burstLikes)
    : buildSyntheticEvents(opts.burstLikes);

  const totalFrames = baseEvents.length * opts.repeat;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          ws: opts.ws,
          repeat: opts.repeat,
          paceMs: opts.paceMs,
          burstLikes: opts.burstLikes,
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

  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Global WebSocket is unavailable in this Node runtime. Run with Node 22+ or --dry-run.');
  }

  const ws = new globalThis.WebSocket(opts.ws);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let sent = 0;
  for (let round = 0; round < opts.repeat; round += 1) {
    for (const ev of baseEvents) {
      const frame = {
        ...ev,
        timestampMs: Date.now(),
        correlationId: `${ev.correlationId}-r${round + 1}`,
        data: ev.data && typeof ev.data === 'object'
          ? {
              ...ev.data,
              eventId: `${ev.data.eventId ?? ev.correlationId}-r${round + 1}`,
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
