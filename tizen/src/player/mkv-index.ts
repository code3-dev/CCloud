import type { MkvSubtitleTrack } from './mkv-subtitles';

/**
 * Selective EBML/MKV index reader.
 *
 * This is not a second container parser: it only reads the elements needed to find the subtitle
 * track and the clusters that carry its blocks (SeekHead, Info, Tracks, Cues). The actual block
 * extraction still goes through the existing `MkvSubtitleScanner`.
 */

export class IndexUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndexUnavailableError';
  }
}

const ID = {
  EBML: 0x1a45dfa3,
  SEGMENT: 0x18538067,
  SEEK_HEAD: 0x114d9b74,
  SEEK: 0x4dbb,
  SEEK_ID: 0x53ab,
  SEEK_POSITION: 0x53ac,
  INFO: 0x1549a966,
  TIMESTAMP_SCALE: 0x2ad7b1,
  DURATION: 0x4489,
  TRACKS: 0x1654ae6b,
  TRACK_ENTRY: 0xae,
  TRACK_NUMBER: 0xd7,
  TRACK_TYPE: 0x83,
  CODEC_ID: 0x86,
  LANGUAGE: 0x22b59c,
  NAME: 0x536e,
  FLAG_DEFAULT: 0x88,
  FLAG_FORCED: 0x55aa,
  CUES: 0x1c53bb6b,
  CUE_POINT: 0xbb,
  CUE_TIME: 0xb3,
  CUE_TRACK_POSITIONS: 0xb7,
  CUE_TRACK: 0xf7,
  CUE_CLUSTER_POSITION: 0xf1,
  CUE_RELATIVE_POSITION: 0xf0,
  CLUSTER: 0x1f43b675,
} as const;

const SUBTITLE_TRACK_TYPE = 0x11;
const VIDEO_TRACK_TYPE = 0x01;
const MAX_REASONABLE_CUES = 200_000;

interface Vint {
  value: number;
  length: number;
  unknown: boolean;
}

export interface EbmlElement {
  id: number;
  /** Declared payload size; -1 when EBML says "unknown". */
  size: number;
  unknown: boolean;
  headerLength: number;
  dataOffset: number;
  /** Payload end clipped to the available buffer. */
  end: number;
  truncated: boolean;
}

export function leadingLength(first: number): number {
  if (first === 0) return 0;
  let length = 1;
  for (let mask = 0x80; mask > 0; mask >>= 1) {
    if (first & mask) return length;
    length += 1;
  }
  return 0;
}

export function readVint(buf: Uint8Array, pos: number, forId: boolean): Vint | null {
  if (pos < 0 || pos >= buf.length) return null;
  const length = leadingLength(buf[pos]);
  if (length < 1 || length > 8) return null;
  if (pos + length > buf.length) return null;
  let value = forId ? buf[pos] : buf[pos] & (0xff >> length);
  let unknown = !forId && (buf[pos] & (0xff >> length)) === (0xff >> length);
  for (let index = 1; index < length; index += 1) {
    const byte = buf[pos + index];
    value = value * 256 + byte;
    if (byte !== 0xff) unknown = false;
  }
  // An unknown-size vint is deliberately all ones and its numeric value is meaningless; it is
  // larger than MAX_SAFE_INTEGER, so the range guard must not reject it.
  if (unknown) return { value: 0, length, unknown: true };
  if (value > Number.MAX_SAFE_INTEGER) return null;
  return { value, length, unknown: false };
}

export function readElement(buf: Uint8Array, pos: number, limit = buf.length): EbmlElement | null {
  const id = readVint(buf, pos, true);
  if (!id) return null;
  const size = readVint(buf, pos + id.length, false);
  if (!size) return null;
  const headerLength = id.length + size.length;
  const dataOffset = pos + headerLength;
  const declaredEnd = size.unknown ? limit : dataOffset + size.value;
  return {
    id: id.value,
    size: size.unknown ? -1 : size.value,
    unknown: size.unknown,
    headerLength,
    dataOffset,
    end: Math.min(limit, declaredEnd),
    truncated: !size.unknown && declaredEnd > limit,
  };
}

function readUInt(buf: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let index = start; index < end; index += 1) value = value * 256 + buf[index];
  return value;
}

function readFloat(buf: Uint8Array, start: number, end: number): number {
  const length = end - start;
  if (length !== 4 && length !== 8) return NaN;
  const view = new DataView(buf.buffer, buf.byteOffset + start, length);
  return length === 4 ? view.getFloat32(0) : view.getFloat64(0);
}

const decoder = new TextDecoder('utf-8', { fatal: false });

function readString(buf: Uint8Array, start: number, end: number): string {
  return decoder.decode(buf.subarray(start, end)).replace(/\u0000+$/g, '').trim();
}

function idNumber(id: Uint8Array): number {
  let value = 0;
  for (let index = 0; index < id.length; index += 1) value = value * 256 + id[index];
  return value >>> 0;
}

export interface MkvTrackInfo {
  number: number;
  type: number;
  codecId: string;
  language: string;
  name: string;
  isDefault: boolean;
  isForced: boolean;
}

export interface MkvCuePoint {
  /** Cue time in milliseconds (TimestampScale is assumed to be the usual 1 ms). */
  timeMs: number;
  track: number;
  /** Absolute file offset of the cluster, already adjusted for Segment data start. */
  clusterOffset: number;
  /** Position of the block inside the cluster, when the muxer wrote it. */
  relativePosition: number | null;
}

export interface MkvIndex {
  segmentDataStart: number;
  totalBytes: number | null;
  timestampScaleNs: number;
  durationMs: number | null;
  tracks: MkvTrackInfo[];
  subtitleTrack: MkvSubtitleTrack | null;
  videoTrack: number | null;
  cues: MkvCuePoint[];
  /** Cue points grouped and sorted per track number. */
  cueGroups: Map<number, MkvCuePoint[]>;
  /** First cluster offset reported by the index, useful for diagnostics. */
  firstClusterOffset: number | null;
}

export interface ByteSource {
  read(
    start: number,
    length: number,
    signal?: AbortSignal
  ): Promise<{
    bytes: Uint8Array;
    total: number | null;
    etag: string | null;
    lastModified: string | null;
  }>;
}

export interface LoadedIndex {
  index: MkvIndex;
  etag: string | null;
  lastModified: string | null;
  totalBytes: number | null;
  requests: number;
  bytes: number;
}

interface SeekEntry {
  id: number;
  position: number;
}

function parseSeekHead(buf: Uint8Array, element: EbmlElement): SeekEntry[] {
  const entries: SeekEntry[] = [];
  let pos = element.dataOffset;
  while (pos < element.end) {
    const child = readElement(buf, pos, element.end);
    if (!child) break;
    if (child.id === ID.SEEK && !child.unknown) {
      let cursor = child.dataOffset;
      let seekId = -1;
      let seekPosition = -1;
      while (cursor < child.end) {
        const field = readElement(buf, cursor, child.end);
        if (!field || field.unknown) break;
        if (field.id === ID.SEEK_ID) {
          seekId = idNumber(buf.subarray(field.dataOffset, field.end));
        } else if (field.id === ID.SEEK_POSITION) {
          seekPosition = readUInt(buf, field.dataOffset, field.end);
        }
        cursor = field.end;
      }
      if (seekId >= 0 && seekPosition >= 0) entries.push({ id: seekId, position: seekPosition });
    }
    if (child.unknown) break;
    pos = child.end;
  }
  return entries;
}

function parseInfo(buf: Uint8Array, element: EbmlElement): {
  timestampScaleNs: number;
  durationMs: number | null;
} {
  let timestampScaleNs = 1_000_000;
  let durationMs: number | null = null;
  let pos = element.dataOffset;
  while (pos < element.end) {
    const field = readElement(buf, pos, element.end);
    if (!field || field.unknown) break;
    if (field.id === ID.TIMESTAMP_SCALE) {
      const value = readUInt(buf, field.dataOffset, field.end);
      if (value > 0) timestampScaleNs = value;
    } else if (field.id === ID.DURATION) {
      const value = readFloat(buf, field.dataOffset, field.end);
      if (Number.isFinite(value) && value > 0) {
        durationMs = (value * timestampScaleNs) / 1_000_000;
      }
    }
    pos = field.end;
  }
  return { timestampScaleNs, durationMs };
}

function parseTracks(buf: Uint8Array, element: EbmlElement): MkvTrackInfo[] {
  const tracks: MkvTrackInfo[] = [];
  let pos = element.dataOffset;
  while (pos < element.end) {
    const entry = readElement(buf, pos, element.end);
    if (!entry) break;
    if (entry.id === ID.TRACK_ENTRY && !entry.unknown) {
      const track: MkvTrackInfo = {
        number: 0,
        type: 0,
        codecId: '',
        language: '',
        name: '',
        isDefault: true,
        isForced: false,
      };
      let cursor = entry.dataOffset;
      while (cursor < entry.end) {
        const field = readElement(buf, cursor, entry.end);
        if (!field || field.unknown) break;
        if (field.id === ID.TRACK_NUMBER) track.number = readUInt(buf, field.dataOffset, field.end);
        else if (field.id === ID.TRACK_TYPE) track.type = readUInt(buf, field.dataOffset, field.end);
        else if (field.id === ID.CODEC_ID) track.codecId = readString(buf, field.dataOffset, field.end);
        else if (field.id === ID.LANGUAGE) track.language = readString(buf, field.dataOffset, field.end);
        else if (field.id === ID.NAME) track.name = readString(buf, field.dataOffset, field.end);
        else if (field.id === ID.FLAG_DEFAULT) track.isDefault = readUInt(buf, field.dataOffset, field.end) !== 0;
        else if (field.id === ID.FLAG_FORCED) track.isForced = readUInt(buf, field.dataOffset, field.end) !== 0;
        cursor = field.end;
      }
      if (track.number > 0 && track.type > 0) tracks.push(track);
    }
    if (entry.unknown) break;
    pos = entry.end;
  }
  return tracks;
}

interface RawCue {
  timeMs: number;
  track: number;
  clusterPosition: number;
  relativePosition: number | null;
}

function parseCues(buf: Uint8Array, element: EbmlElement, segmentDataStart: number): MkvCuePoint[] {
  const cues: MkvCuePoint[] = [];
  let pos = element.dataOffset;
  while (pos < element.end && cues.length < MAX_REASONABLE_CUES) {
    const point = readElement(buf, pos, element.end);
    if (!point) break;
    if (point.id === ID.CUE_POINT && !point.unknown) {
      let cursor = point.dataOffset;
      let timeMs: number | null = null;
      const positions: Array<{ track: number; clusterPosition: number; relativePosition: number | null }> = [];
      while (cursor < point.end) {
        const field = readElement(buf, cursor, point.end);
        if (!field || field.unknown) break;
        if (field.id === ID.CUE_TIME) {
          timeMs = readUInt(buf, field.dataOffset, field.end);
        } else if (field.id === ID.CUE_TRACK_POSITIONS) {
          let inner = field.dataOffset;
          let track = 0;
          let clusterPosition = -1;
          let relativePosition: number | null = null;
          while (inner < field.end) {
            const part = readElement(buf, inner, field.end);
            if (!part || part.unknown) break;
            if (part.id === ID.CUE_TRACK) track = readUInt(buf, part.dataOffset, part.end);
            else if (part.id === ID.CUE_CLUSTER_POSITION) {
              clusterPosition = readUInt(buf, part.dataOffset, part.end);
            } else if (part.id === ID.CUE_RELATIVE_POSITION) {
              relativePosition = readUInt(buf, part.dataOffset, part.end);
            }
            inner = part.end;
          }
          if (track > 0 && clusterPosition >= 0) {
            positions.push({ track, clusterPosition, relativePosition });
          }
        }
        cursor = field.end;
      }
      if (timeMs !== null) {
        for (const position of positions) {
          cues.push({
            timeMs,
            track: position.track,
            clusterOffset: segmentDataStart + position.clusterPosition,
            relativePosition: position.relativePosition,
          });
        }
      }
    }
    if (point.unknown) break;
    pos = point.end;
  }
  return cues;
}

function chooseSubtitle(tracks: MkvTrackInfo[]): MkvSubtitleTrack | null {
  const text = tracks
    .filter((track) => track.type === SUBTITLE_TRACK_TYPE && /^S_TEXT\/(ASS|SSA|UTF8|TEXT|WEBVTT)$/i.test(track.codecId))
    .map((track) => ({
      number: track.number,
      codecId: track.codecId,
      language: track.language,
      name: track.name,
    }));
  if (!text.length) return null;
  const persian = text.find((track) => /^(per|fa|fas|persian)$/i.test(track.language));
  return persian || text[0];
}

function findSeekHead(
  buf: Uint8Array,
  segmentDataStart: number,
  limit: number
): { element: EbmlElement; entries: SeekEntry[] } | null {
  let pos = segmentDataStart;
  let inspected = 0;
  while (pos < limit && inspected < 32) {
    const element = readElement(buf, pos, limit);
    if (!element) return null;
    if (element.id === ID.SEEK_HEAD && !element.unknown) {
      return { element, entries: parseSeekHead(buf, element) };
    }
    // Media data starts at the first Cluster; searching further would download video bytes.
    if (element.truncated || element.unknown) return null;
    pos = element.end;
    inspected += 1;
  }
  return null;
}

/**
 * Reads the minimum metadata to locate the subtitle track and its cue index. Every read is
 * sequential and validated by `HttpRangeSource`.
 */
export async function loadMkvIndex(
  source: ByteSource,
  options: {
    metadataBytes: number;
    rangeBytes: number;
    maxCuesBytes: number;
    signal?: AbortSignal;
  }
): Promise<LoadedIndex> {
  let requests = 0;
  let bytes = 0;
  let etag: string | null = null;
  let lastModified: string | null = null;
  let totalBytes: number | null = null;

  const read = async (start: number, length: number): Promise<Uint8Array> => {
    const result = await source.read(start, Math.max(1, length), options.signal);
    requests += 1;
    bytes += result.bytes.length;
    if (result.total !== null) totalBytes = result.total;
    if (result.etag) etag = result.etag;
    if (result.lastModified) lastModified = result.lastModified;
    return result.bytes;
  };

  const meta = await read(0, options.metadataBytes);

  const ebml = readElement(meta, 0);
  if (!ebml || ebml.id !== ID.EBML) {
    throw new IndexUnavailableError('The file does not start with an EBML header.');
  }
  const segment = readElement(meta, ebml.end);
  if (!segment || segment.id !== ID.SEGMENT) {
    throw new IndexUnavailableError('The file does not contain a Matroska Segment.');
  }
  const segmentDataStart = segment.dataOffset;
  const segmentEnd = segment.unknown ? Number.MAX_SAFE_INTEGER : segmentDataStart + segment.size;

  let seekHead = findSeekHead(meta, segmentDataStart, meta.length);
  let infoPosition: number | null = null;
  let tracksPosition: number | null = null;
  let cuesPosition: number | null = null;

  if (seekHead) {
    for (const entry of seekHead.entries) {
      const absolute = segmentDataStart + entry.position;
      if (absolute >= segmentEnd) continue;
      if (entry.id === ID.INFO) infoPosition = absolute;
      else if (entry.id === ID.TRACKS) tracksPosition = absolute;
      else if (entry.id === ID.CUES) cuesPosition = absolute;
    }
  } else {
    // Some muxers omit SeekHead. Tracks still has to be before the first cluster.
    let pos = segmentDataStart;
    while (pos < meta.length) {
      const element = readElement(meta, pos, meta.length);
      if (!element) break;
      if (element.id === ID.TRACKS) {
        tracksPosition = pos;
        break;
      }
      if (element.id === ID.CLUSTER || element.truncated) break;
      pos = element.end;
    }
  }

  // Info first: its TimestampScale/duration are cheap and improve diagnostics.
  let timestampScaleNs = 1_000_000;
  let durationMs: number | null = null;
  if (infoPosition !== null) {
    let buffer = infoPosition >= 0 && infoPosition < meta.length ? meta : null;
    let base = 0;
    if (!buffer) {
      buffer = await read(infoPosition, options.metadataBytes);
      base = infoPosition;
    }
    const info = readElement(buffer, infoPosition - base, buffer.length);
    if (info && info.id === ID.INFO && !info.truncated) {
      const parsed = parseInfo(buffer, info);
      timestampScaleNs = parsed.timestampScaleNs;
      durationMs = parsed.durationMs;
    }
  }

  if (tracksPosition === null) {
    throw new IndexUnavailableError('The video does not declare a Tracks element.');
  }
  let tracksBuffer = tracksPosition < meta.length ? meta : null;
  let tracksBase = 0;
  if (!tracksBuffer) {
    tracksBuffer = await read(tracksPosition, options.metadataBytes);
    tracksBase = tracksPosition;
  }
  const tracksElement = readElement(tracksBuffer, tracksPosition - tracksBase, tracksBuffer.length);
  if (!tracksElement || tracksElement.id !== ID.TRACKS || tracksElement.truncated) {
    throw new IndexUnavailableError('The Tracks element could not be read completely.');
  }
  const tracks = parseTracks(tracksBuffer, tracksElement);
  if (!tracks.length) throw new IndexUnavailableError('The video declares no usable tracks.');
  const subtitleTrack = chooseSubtitle(tracks);
  if (!subtitleTrack) {
    throw new IndexUnavailableError('This video does not contain an ASS/SSA subtitle track.');
  }
  const video = tracks.find((track) => track.type === VIDEO_TRACK_TYPE);

  if (cuesPosition === null) {
    throw new IndexUnavailableError('This video has no Cues index, so random access is unavailable.');
  }

  // Read the Cues element header first, then only as many chunks as its size requires.
  const cueLimit = totalBytes !== null ? Math.min(options.maxCuesBytes, totalBytes - cuesPosition) : options.maxCuesBytes;
  if (cueLimit <= 0) throw new IndexUnavailableError('The Cues index lies outside the file.');
  const firstCueChunk = await read(cuesPosition, Math.min(options.rangeBytes, cueLimit));
  const cuesElement = readElement(firstCueChunk, 0, firstCueChunk.length);
  if (!cuesElement || cuesElement.id !== ID.CUES || cuesElement.unknown) {
    throw new IndexUnavailableError('The Cues element could not be read.');
  }
  const cueElementSize = cuesElement.headerLength + cuesElement.size;
  if (cueElementSize > options.maxCuesBytes) {
    throw new IndexUnavailableError('The Cues index is too large to use on this TV.');
  }
  let cuesBuffer = firstCueChunk;
  if (cueElementSize > firstCueChunk.length) {
    const parts: Uint8Array[] = [firstCueChunk];
    let received = firstCueChunk.length;
    while (received < cueElementSize && received < options.maxCuesBytes) {
      const want = Math.min(options.rangeBytes, cueElementSize - received, options.maxCuesBytes - received);
      if (want <= 0) break;
      const part = await read(cuesPosition + received, want);
      parts.push(part);
      received += part.length;
      if (part.length === 0) break;
    }
    cuesBuffer = concatBytes(parts);
  }
  const completeCues = readElement(cuesBuffer, 0, cuesBuffer.length);
  if (!completeCues || completeCues.truncated) {
    throw new IndexUnavailableError('The Cues index was not received completely.');
  }
  const cues = parseCues(cuesBuffer, completeCues, segmentDataStart);
  if (!cues.length) throw new IndexUnavailableError('The Cues index contains no seek points.');

  const cueGroups = groupCues(cues);
  let firstClusterOffset: number | null = null;
  cues.forEach((cue) => {
    if (firstClusterOffset === null || cue.clusterOffset < firstClusterOffset) {
      firstClusterOffset = cue.clusterOffset;
    }
  });

  return {
    index: {
      segmentDataStart,
      totalBytes,
      timestampScaleNs,
      durationMs,
      tracks,
      subtitleTrack,
      videoTrack: video ? video.number : null,
      cues,
      cueGroups,
      firstClusterOffset,
    },
    etag,
    lastModified,
    totalBytes,
    requests,
    bytes,
  };
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function groupCues(cues: MkvCuePoint[]): Map<number, MkvCuePoint[]> {
  const groups = new Map<number, MkvCuePoint[]>();
  for (const cue of cues) {
    const list = groups.get(cue.track);
    if (list) list.push(cue);
    else groups.set(cue.track, [cue]);
  }
  for (const list of groups.values()) list.sort((a, b) => a.timeMs - b.timeMs || a.clusterOffset - b.clusterOffset);
  return groups;
}

export interface CueAnchor {
  timeMs: number;
  clusterOffset: number;
  track: number;
  relativePosition: number | null;
}

function lastIndexAtOrBefore(list: MkvCuePoint[], targetMs: number): number {
  let low = 0;
  let high = list.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (list[middle].timeMs <= targetMs) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

export interface AnchorOptions {
  /**
   * Ignore cue points older than this when picking a cluster to start from. Without a limit a
   * sparse track can point at a cue minutes behind the playhead, and the scanner then has to read
   * through video it cannot use. Defaults to no limit, which keeps the historical behaviour.
   */
  maxBacktrackMs?: number;
}

/**
 * Picks the earliest cluster that can contain a cue at or before the target time. Starting at the
 * earliest candidate matters: a subtitle block may live in an earlier cluster than the closest
 * video keyframe cue. With `maxBacktrackMs` the search is bounded, so a cue point far behind the
 * target cannot drag the scanner backwards; the closest usable cluster is chosen instead.
 */
export function selectAnchor(
  index: MkvIndex,
  targetMs: number,
  options: AnchorOptions = {}
): CueAnchor | null {
  const order: number[] = [];
  if (index.subtitleTrack) order.push(index.subtitleTrack.number);
  if (index.videoTrack !== null && order.indexOf(index.videoTrack) < 0) order.push(index.videoTrack);
  for (const track of index.cueGroups.keys()) {
    if (order.indexOf(track) < 0) order.push(track);
  }

  const limit = options.maxBacktrackMs ?? Number.POSITIVE_INFINITY;
  let earliest: MkvCuePoint | null = null;
  let nearest: MkvCuePoint | null = null;
  let firstAfter: MkvCuePoint | null = null;
  for (const track of order) {
    const list = index.cueGroups.get(track);
    if (!list || !list.length) continue;
    const atOrBefore = lastIndexAtOrBefore(list, targetMs);
    if (atOrBefore < 0) {
      if (!firstAfter || list[0].clusterOffset < firstAfter.clusterOffset) firstAfter = list[0];
      continue;
    }
    const candidate = list[atOrBefore];
    if (
      candidate.timeMs >= targetMs - limit &&
      (!earliest || candidate.clusterOffset < earliest.clusterOffset)
    ) {
      earliest = candidate;
    }
    if (
      !nearest ||
      candidate.timeMs > nearest.timeMs ||
      (candidate.timeMs === nearest.timeMs && candidate.clusterOffset > nearest.clusterOffset)
    ) {
      nearest = candidate;
    }
  }

  // A cue after the target is only usable when the target precedes the whole index; otherwise
  // starting there would skip every cue between the target and that point.
  const best = earliest || firstAfter || nearest;
  if (!best) return null;
  return {
    timeMs: best.timeMs,
    clusterOffset: best.clusterOffset,
    track: best.track,
    relativePosition: best.relativePosition,
  };
}
