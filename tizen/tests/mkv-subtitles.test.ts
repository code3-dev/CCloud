import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CueStream,
  MkvSubtitleScanner,
  packetsToCues,
  SubtitlePacket,
} from '../src/player/mkv-subtitles';
import type { SubtitleCue } from '../src/player/ass-to-srt';
import { looksLikeMatroska } from '../src/player/subtitle-sidecar';

const encoder = new TextEncoder();

const ID = {
  segment: [0x18, 0x53, 0x80, 0x67],
  tracks: [0x16, 0x54, 0xae, 0x6b],
  trackEntry: [0xae],
  trackNumber: [0xd7],
  trackType: [0x83],
  codecId: [0x86],
  language: [0x22, 0xb5, 0x9c],
  name: [0x53, 0x6e],
  cluster: [0x1f, 0x43, 0xb6, 0x75],
  timestamp: [0xe7],
  simpleBlock: [0xa3],
  blockGroup: [0xa0],
  block: [0xa1],
  blockDuration: [0x9b],
} as const;

function concat(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function sizeVint(value: number): Uint8Array {
  let length = 1;
  while (length < 8 && value >= Math.pow(2, 7 * length) - 1) length += 1;
  const bytes = new Uint8Array(length);
  let rest = value;
  for (let index = length - 1; index >= 0; index -= 1) {
    bytes[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  bytes[0] |= 0x80 >> (length - 1);
  return bytes;
}

function element(id: readonly number[], payload: Uint8Array): Uint8Array {
  return concat(new Uint8Array(id), sizeVint(payload.length), payload);
}

function uint(value: number): Uint8Array {
  const bytes: number[] = [];
  let rest = value;
  do {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  } while (rest > 0);
  return new Uint8Array(bytes);
}

function text(value: string): Uint8Array {
  return encoder.encode(value);
}

interface TrackSpec {
  number: number;
  type: number;
  codec: string;
  language: string;
  name: string;
}

function trackEntry(spec: TrackSpec): Uint8Array {
  return element(
    ID.trackEntry,
    concat(
      element(ID.trackNumber, uint(spec.number)),
      element(ID.trackType, uint(spec.type)),
      element(ID.codecId, text(spec.codec)),
      element(ID.language, text(spec.language)),
      element(ID.name, text(spec.name))
    )
  );
}

function blockPayload(track: number, relativeMs: number, data: string, keyframe = true): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = 0x80 | track;
  const relative = relativeMs & 0xffff;
  header[1] = (relative >> 8) & 0xff;
  header[2] = relative & 0xff;
  header[3] = keyframe ? 0x80 : 0x00;
  return concat(header, text(data));
}

function simpleBlock(track: number, relativeMs: number, data: string): Uint8Array {
  return element(ID.simpleBlock, blockPayload(track, relativeMs, data));
}

function cluster(timestamp: number, ...blocks: Uint8Array[]): Uint8Array {
  return element(ID.cluster, concat(element(ID.timestamp, uint(timestamp)), ...blocks));
}

const ASS_TRACKS = element(
  ID.tracks,
  concat(
    trackEntry({ number: 1, type: 0x02, codec: 'V_MPEG4/ISO/AVC', language: '', name: 'Video' }),
    trackEntry({ number: 2, type: 0x11, codec: 'S_TEXT/ASS', language: 'eng', name: 'Signs' }),
    trackEntry({ number: 3, type: 0x11, codec: 'S_TEXT/ASS', language: 'per', name: 'Persian' }),
    trackEntry({ number: 4, type: 0x02, codec: 'A_AAC', language: 'per', name: 'Audio' })
  )
);

const SEGMENT = element(
  ID.segment,
  concat(
    ASS_TRACKS,
    cluster(
      1000,
      simpleBlock(1, 0, 'video frame bytes'),
      simpleBlock(2, 0, '0,0,Signs,,0,0,0,,{\\b1}English sign{\\b0}'),
      simpleBlock(3, 0, '0,0,Default,,0,0,0,,سلام, دنیا\\Nخط دوم')
    ),
    cluster(
      4000,
      simpleBlock(1, 0, 'another video frame'),
      element(
        ID.blockGroup,
        concat(
          element(ID.block, blockPayload(3, 1000, '0,0,Default,,0,0,0,,Second line', false)),
          element(ID.blockDuration, uint(2000))
        )
      )
    ),
    cluster(8000, simpleBlock(3, 500, '0,0,Default,,0,0,0,,Third line'))
  )
);

function scan(input: Uint8Array, chunkSize: number): {
  packets: SubtitlePacket[];
  scanner: MkvSubtitleScanner;
} {
  const packets: SubtitlePacket[] = [];
  const scanner = new MkvSubtitleScanner({ onPacket: (packet) => packets.push(packet) });
  for (let offset = 0; offset < input.length; offset += chunkSize) {
    scanner.push(input.subarray(offset, Math.min(input.length, offset + chunkSize)));
  }
  scanner.finish();
  return { packets, scanner };
}

describe('MKV subtitle scanner', () => {
  it('finds the Persian ASS track and ignores the English one', () => {
    const { scanner } = scan(SEGMENT, 7);
    assert.ok(scanner.chosenTrack);
    assert.equal(scanner.chosenTrack.number, 3);
    assert.equal(scanner.chosenTrack.language, 'per');
    assert.equal(scanner.tracks.length, 2);
  });

  it('collects packets with cluster timestamps across arbitrary chunk boundaries', () => {
    const { packets } = scan(SEGMENT, 5);
    assert.equal(packets.length, 3);
    assert.equal(packets[0].startMs, 1000);
    assert.match(packets[0].text, /سلام/);
    assert.equal(packets[1].startMs, 5000);
    assert.equal(packets[1].durationMs, 2000);
    assert.equal(packets[2].startMs, 8500);
  });

  it('converts packets into plain cues with correct timings and multiline text', () => {
    const { packets, scanner } = scan(SEGMENT, 11);
    const cues = packetsToCues(scanner.chosenTrack?.codecId || '', packets);
    assert.equal(cues.length, 3);
    assert.equal(cues[0].text, 'سلام, دنیا\nخط دوم');
    assert.equal(cues[0].start, 1000);
    assert.equal(cues[0].end, 5000);
    assert.equal(cues[1].end, 7000);
    assert.equal(cues[2].text, 'Third line');
  });

  it('works when the whole file arrives in one chunk', () => {
    const { packets } = scan(SEGMENT, SEGMENT.length);
    assert.equal(packets.length, 3);
  });

  it('supports plain UTF-8 subtitle tracks', () => {
    const tracks = element(
      ID.tracks,
      trackEntry({ number: 1, type: 0x11, codec: 'S_TEXT/UTF8', language: 'per', name: 'Persian' })
    );
    const data = element(
      ID.segment,
      concat(tracks, cluster(2000, simpleBlock(1, 0, 'Only plain text')))
    );
    const { packets, scanner } = scan(data, 6);
    const cues = packetsToCues(scanner.chosenTrack?.codecId || '', packets);
    assert.equal(cues.length, 1);
    assert.equal(cues[0].text, 'Only plain text');
    assert.equal(cues[0].start, 2000);
    assert.equal(cues[0].end, 5000);
  });

  it('recognises Matroska stream URLs', () => {
    assert.equal(looksLikeMatroska('http://cdn/file.mkv'), true);
    assert.equal(looksLikeMatroska('http://cdn/file.MKV?token=1'), true);
    assert.equal(looksLikeMatroska('http://cdn/file.mp4'), false);
    assert.equal(looksLikeMatroska('http://cdn/stream', 'mkv'), true);
  });
});

describe('incremental packet conversion', () => {
  const packets: SubtitlePacket[] = [
    { startMs: 1000, durationMs: 0, text: '0,0,Default,,0,0,0,,First' },
    { startMs: 3000, durationMs: 0, text: '0,0,Default,,0,0,0,,Second' },
    { startMs: 8000, durationMs: 1500, text: '0,0,Default,,0,0,0,,Third' },
  ];

  it('produces exactly the same cues as the batch conversion', () => {
    const emitted: SubtitleCue[] = [];
    const stream = new CueStream('S_TEXT/ASS', (cue) => emitted.push(cue));
    for (const packet of packets) stream.push(packet);
    const finished = stream.finish();
    assert.deepEqual(finished, packetsToCues('S_TEXT/ASS', packets));
    assert.deepEqual(emitted, finished);
  });

  it('hands cues over during the scan and holds only packets without a duration', () => {
    const emitted: SubtitleCue[] = [];
    const stream = new CueStream('S_TEXT/ASS', (cue) => emitted.push(cue));

    stream.push(packets[0]);
    assert.equal(emitted.length, 0);
    stream.push(packets[1]);
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].end, 3000);
    // The third packet carries its own end time, so it is usable immediately instead of waiting
    // for the next dialogue (which can be far away, especially after a seek).
    stream.push(packets[2]);
    assert.equal(emitted.length, 3);
    assert.equal(emitted[1].end, 8000);
    assert.equal(emitted[2].end, 9500);
    stream.finish();
    assert.equal(emitted.length, 3);
  });

  it('emits a duration-bearing cue without waiting for another packet', () => {
    const emitted: SubtitleCue[] = [];
    const stream = new CueStream('S_TEXT/ASS', (cue) => emitted.push(cue));
    stream.push({ startMs: 289_760, durationMs: 1210, text: '0,0,Default,,0,0,0,,Now' });
    assert.deepEqual(emitted, [{ start: 289_760, end: 290_970, text: 'Now' }]);
    assert.deepEqual(stream.finish(), emitted);
  });

  it('uses packet durations and drops empty dialogue while streaming', () => {
    const emitted: SubtitleCue[] = [];
    const stream = new CueStream('S_TEXT/ASS', (cue) => emitted.push(cue));
    stream.push({ startMs: 1000, durationMs: 2000, text: '0,0,Default,,0,0,0,,{\\b1}{\\b0}' });
    stream.push({ startMs: 4000, durationMs: 1000, text: '0,0,Default,,0,0,0,,Kept' });
    stream.finish();
    assert.deepEqual(emitted, [{ start: 4000, end: 5000, text: 'Kept' }]);
  });
});
