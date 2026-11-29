/**
 * Synthetic Matroska fixture for the subtitle scanner tests.
 *
 * The file is deliberately small but structurally complete: EBML header, unknown-size Segment,
 * SeekHead (Info/Tracks/Cues), Info, Tracks (video + English ASS + Persian ASS), padded clusters
 * with real ASS dialogue and a Cues index at the end that points at every cluster.
 *
 * Cluster offsets are written with fixed-width vints so the SeekHead/Cues element sizes do not
 * depend on the values; the layout is therefore identical between the measuring pass and the
 * final pass.
 */
import type { ByteSource } from '../src/player/mkv-index';

const encoder = new TextEncoder();

export const ID = {
  ebml: [0x1a, 0x45, 0xdf, 0xa3],
  ebmlVersion: [0x42, 0x86],
  ebmlReadVersion: [0x42, 0xf7],
  ebmlMaxIdLength: [0x42, 0xf2],
  ebmlMaxSizeLength: [0x42, 0xf3],
  docType: [0x42, 0x82],
  docTypeVersion: [0x42, 0x87],
  docTypeReadVersion: [0x42, 0x85],
  segment: [0x18, 0x53, 0x80, 0x67],
  seekHead: [0x11, 0x4d, 0x9b, 0x74],
  seek: [0x4d, 0xbb],
  seekId: [0x53, 0xab],
  seekPosition: [0x53, 0xac],
  info: [0x15, 0x49, 0xa9, 0x66],
  timestampScale: [0x2a, 0xd7, 0xb1],
  tracks: [0x16, 0x54, 0xae, 0x6b],
  trackEntry: [0xae],
  trackNumber: [0xd7],
  trackType: [0x83],
  codecId: [0x86],
  language: [0x22, 0xb5, 0x9c],
  name: [0x53, 0x6e],
  flagDefault: [0x88],
  flagForced: [0x55, 0xaa],
  cluster: [0x1f, 0x43, 0xb6, 0x75],
  timestamp: [0xe7],
  simpleBlock: [0xa3],
  cues: [0x1c, 0x53, 0xbb, 0x6b],
  cuePoint: [0xbb],
  cueTime: [0xb3],
  cueTrackPositions: [0xb7],
  cueTrack: [0xf7],
  cueClusterPosition: [0xf1],
} as const;

const SEEK_ID_INFO = [0x15, 0x49, 0xa9, 0x66];
const SEEK_ID_TRACKS = [0x16, 0x54, 0xae, 0x6b];
const SEEK_ID_CUES = [0x1c, 0x53, 0xbb, 0x6b];

export function concat(...parts: Uint8Array[]): Uint8Array {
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

export function element(id: readonly number[], payload: Uint8Array): Uint8Array {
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

function uintFixed(value: number, width: number): Uint8Array {
  const bytes = new Uint8Array(width);
  let rest = value;
  for (let index = width - 1; index >= 0; index -= 1) {
    bytes[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return bytes;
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
  forced?: boolean;
}

function trackEntry(spec: TrackSpec): Uint8Array {
  return element(
    ID.trackEntry,
    concat(
      element(ID.trackNumber, uint(spec.number)),
      element(ID.trackType, uint(spec.type)),
      element(ID.codecId, text(spec.codec)),
      element(ID.language, text(spec.language)),
      element(ID.name, text(spec.name)),
      element(ID.flagDefault, uint(1)),
      element(ID.flagForced, uint(spec.forced ? 1 : 0))
    )
  );
}

function blockPayload(track: number, relativeMs: number, data: string): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = 0x80 | track;
  const relative = relativeMs & 0xffff;
  header[1] = (relative >> 8) & 0xff;
  header[2] = relative & 0xff;
  header[3] = 0x80;
  return concat(header, text(data));
}

function simpleBlock(track: number, relativeMs: number, data: string): Uint8Array {
  return element(ID.simpleBlock, blockPayload(track, relativeMs, data));
}

function seekEntry(id: readonly number[], position: number): Uint8Array {
  return element(
    ID.seek,
    concat(element(ID.seekId, new Uint8Array(id)), element(ID.seekPosition, uintFixed(position, 4)))
  );
}

function seekHead(infoPosition: number, tracksPosition: number, cuesPosition: number): Uint8Array {
  return element(
    ID.seekHead,
    concat(
      seekEntry(SEEK_ID_INFO, infoPosition),
      seekEntry(SEEK_ID_TRACKS, tracksPosition),
      seekEntry(SEEK_ID_CUES, cuesPosition)
    )
  );
}

function cuePoint(timeMs: number, track: number, clusterOffset: number): Uint8Array {
  return element(
    ID.cuePoint,
    concat(
      element(ID.cueTime, uint(timeMs)),
      element(
        ID.cueTrackPositions,
        concat(
          element(ID.cueTrack, uint(track)),
          element(ID.cueClusterPosition, uintFixed(clusterOffset, 8))
        )
      )
    )
  );
}

function buildCluster(timeMs: number, index: number, videoPadding: number): Uint8Array {
  const filler = 'v'.repeat(videoPadding);
  return element(
    ID.cluster,
    concat(
      element(ID.timestamp, uint(timeMs)),
      simpleBlock(1, 0, `video-frame-${index}-${filler}`),
      simpleBlock(3, 0, `0,0,Default,,0,0,0,,Line ${index + 1}`)
    )
  );
}

export interface FixtureCluster {
  timeMs: number;
  /** Offset relative to the Segment data start, exactly like a CueClusterPosition. */
  relativeOffset: number;
  absoluteOffset: number;
}

export interface MkvFixture {
  bytes: Uint8Array;
  segmentDataStart: number;
  totalBytes: number;
  clusters: FixtureCluster[];
  subtitleTrack: number;
  videoTrack: number;
  cueTimes: number[];
}

export interface FixtureOptions {
  clusterTimes?: number[];
  /** Padding bytes in each cluster's video block; larger values spread clusters further apart. */
  videoPadding?: number;
  /** Set to false to omit the Cues element (and its SeekHead entry). */
  cues?: boolean;
  /**
   * Cluster indices that also get a subtitle-track cue point. Defaults to every cluster. A short
   * list simulates a real file whose subtitle index only marks the blocks that exist, leaving
   * long stretches without any cue point for that track.
   */
  subtitleCueIndices?: number[];
}

export function buildMkvFixture(options: FixtureOptions = {}): MkvFixture {
  const clusterTimes = options.clusterTimes || [0, 4000, 8000, 12000, 16000, 20000];
  const videoPadding = options.videoPadding === undefined ? 7000 : options.videoPadding;
  const withCues = options.cues !== false;
  const subtitleTrack = 3;
  const videoTrack = 1;

  const ebml = element(
    ID.ebml,
    concat(
      element(ID.ebmlVersion, uint(1)),
      element(ID.ebmlReadVersion, uint(1)),
      element(ID.ebmlMaxIdLength, uint(4)),
      element(ID.ebmlMaxSizeLength, uint(8)),
      element(ID.docType, text('matroska')),
      element(ID.docTypeVersion, uint(4)),
      element(ID.docTypeReadVersion, uint(2))
    )
  );
  // Unknown-size Segment: the total size is not needed and keeps the fixture independent of it.
  const segmentHeader = concat(
    new Uint8Array(ID.segment),
    new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
  );
  const segmentDataStart = ebml.length + segmentHeader.length;

  const info = element(ID.info, concat(element(ID.timestampScale, uint(1_000_000))));
  const tracks = element(
    ID.tracks,
    concat(
      trackEntry({
        number: videoTrack,
        type: 0x01,
        codec: 'V_MPEG4/ISO/AVC',
        language: '',
        name: 'Video',
      }),
      trackEntry({
        number: 2,
        type: 0x11,
        codec: 'S_TEXT/ASS',
        language: 'eng',
        name: 'Signs',
      }),
      trackEntry({
        number: subtitleTrack,
        type: 0x11,
        codec: 'S_TEXT/ASS',
        language: 'per',
        name: 'Persian',
        forced: true,
      })
    )
  );

  const clusters = clusterTimes.map((timeMs, index) => buildCluster(timeMs, index, videoPadding));
  // Measure the SeekHead with placeholder positions: its width is fixed because every position
  // uses a 4-byte vint, so the real values do not change any offset.
  const placeholderSeekHead = withCues
    ? seekHead(0, 0, 0)
    : element(ID.seekHead, concat(seekEntry(SEEK_ID_INFO, 0), seekEntry(SEEK_ID_TRACKS, 0)));
  const prefixLength = placeholderSeekHead.length + info.length + tracks.length;

  const clusterEntries: FixtureCluster[] = [];
  let relative = prefixLength;
  for (const cluster of clusters) {
    clusterEntries.push({
      timeMs: clusterTimes[clusterEntries.length],
      relativeOffset: relative,
      absoluteOffset: segmentDataStart + relative,
    });
    relative += cluster.length;
  }
  const cuesRelative = relative;

  const cuesElement = withCues
    ? element(
        ID.cues,
        concat(
          ...clusterEntries.map((entry) => cuePoint(entry.timeMs, videoTrack, entry.relativeOffset)),
          ...clusterEntries
            .filter(
              (_entry, index) =>
                !options.subtitleCueIndices || options.subtitleCueIndices.indexOf(index) >= 0
            )
            .map((entry) => cuePoint(entry.timeMs, subtitleTrack, entry.relativeOffset))
        )
      )
    : new Uint8Array(0);

  const realSeekHead = withCues
    ? seekHead(placeholderSeekHead.length, placeholderSeekHead.length + info.length, cuesRelative)
    : element(
        ID.seekHead,
        concat(
          seekEntry(SEEK_ID_INFO, placeholderSeekHead.length),
          seekEntry(SEEK_ID_TRACKS, placeholderSeekHead.length + info.length)
        )
      );

  const bytes = concat(
    ebml,
    segmentHeader,
    realSeekHead,
    info,
    tracks,
    ...clusters,
    cuesElement
  );

  return {
    bytes,
    segmentDataStart,
    totalBytes: bytes.length,
    clusters: clusterEntries,
    subtitleTrack,
    videoTrack,
    cueTimes: clusterTimes.slice(),
  };
}

/** Node's typings reject a bare Uint8Array here, so hand Response an exact ArrayBuffer copy. */
function bodyInit(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

export interface FakeRequest {
  start: number;
  end: number;
  status: number;
}

export interface FakeTransport {
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  requests: FakeRequest[];
  total: number;
  etag: string;
  lastModified: string;
}

export interface FakeTransportOptions {
  etag?: string;
  lastModified?: string;
  /** Set to false to simulate a server that ignores Range and returns 200 + the whole file. */
  supportRange?: boolean;
  /**
   * Called before a Range response is handed back, with the zero-based request ordinal. Awaiting
   * here lets a test keep a read in flight (for example to race it against a seek).
   */
  gate?: (ordinal: number) => void | Promise<void>;
}

/** In-memory stand-in for the CDN, including Content-Range validation material. */
export function createFakeTransport(
  bytes: Uint8Array,
  options: FakeTransportOptions = {}
): FakeTransport {
  const total = bytes.length;
  const etag = options.etag === undefined ? '"fixture-etag"' : options.etag;
  const lastModified =
    options.lastModified === undefined ? 'Mon, 01 Jan 2024 00:00:00 GMT' : options.lastModified;
  const supportRange = options.supportRange !== false;
  const requests: FakeRequest[] = [];

  const fetchImpl = async (_input: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const range = headers.get('range');
    if (options.gate) await options.gate(requests.length);
    if (!range || !supportRange) {
      requests.push({ start: 0, end: total - 1, status: 200 });
      return new Response(bodyInit(bytes), {
        status: 200,
        headers: {
          'content-length': String(total),
          etag,
          'last-modified': lastModified,
          'content-type': 'application/octet-stream',
        },
      });
    }

    const match = /^bytes=(\d+)-(\d+)$/.exec(range.trim());
    if (!match) {
      requests.push({ start: 0, end: 0, status: 416 });
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), total - 1);
    if (start >= total || start > end) {
      requests.push({ start, end, status: 416 });
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } });
    }
    requests.push({ start, end, status: 206 });
    const body = bytes.subarray(start, end + 1);
    return new Response(bodyInit(body), {
      status: 206,
      headers: {
        'content-range': `bytes ${start}-${end}/${total}`,
        'content-length': String(body.length),
        'accept-ranges': 'bytes',
        etag,
        'last-modified': lastModified,
        'content-type': 'application/octet-stream',
      },
    });
  };

  return { fetchImpl, requests, total, etag, lastModified };
}

export interface FakeByteSource extends ByteSource {
  requests: Array<{ start: number; length: number }>;
}

/** ByteSource used by the index tests; it bypasses HTTP but reports reads identically. */
export function createFakeByteSource(
  bytes: Uint8Array,
  options: { etag?: string; lastModified?: string } = {}
): FakeByteSource {
  const requests: Array<{ start: number; length: number }> = [];
  const etag = options.etag === undefined ? '"fixture-etag"' : options.etag;
  const lastModified =
    options.lastModified === undefined ? 'Mon, 01 Jan 2024 00:00:00 GMT' : options.lastModified;
  return {
    requests,
    async read(start: number, length: number) {
      requests.push({ start, length });
      const end = Math.min(start + length, bytes.length);
      return {
        bytes: bytes.subarray(start, end),
        total: bytes.length,
        etag,
        lastModified,
      };
    },
  };
}
