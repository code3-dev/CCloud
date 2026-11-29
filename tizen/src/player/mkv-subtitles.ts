import { convertAssToSrt, formatAssTime, parseSrt, SubtitleCue } from './ass-to-srt';

/**
 * Minimal streaming Matroska (MKV) subtitle scanner.
 *
 * AVPlay on Tizen 6.0 hides `S_TEXT/ASS` tracks from `getTotalTrackInfo()` and never exposes
 * their cues. The only remaining source is the container itself, so this scanner walks the EBML
 * byte stream, finds the subtitle track declared in `Tracks`, and collects its packets from
 * `SimpleBlock` / `Block` elements.
 *
 * It is designed to run on a stream of network chunks: memory stays bounded by one block, and
 * every video/audio block is skipped without being buffered once its track number is known.
 */

export interface MkvSubtitleTrack {
  number: number;
  codecId: string;
  language: string;
  name: string;
}

export interface SubtitlePacket {
  startMs: number;
  durationMs: number;
  text: string;
}

export interface MkvClusterInfo {
  /** Cluster timestamp in milliseconds, already adjusted by TimestampScale where available. */
  timestampMs: number;
  /** Bytes consumed from the start of this scanner's stream, after the timestamp element. */
  position: number;
}

export interface MkvScannerOptions {
  onPacket?: (packet: SubtitlePacket) => void;
  /** Reports cluster timestamps so indexed scanning can track its covered time range. */
  onCluster?: (cluster: MkvClusterInfo) => void;
  /**
   * Starts the scanner with a known subtitle track. Needed when a Range read begins at a
   * cluster and the Tracks element is not part of the stream.
   */
  track?: MkvSubtitleTrack;
}

/**
 * The same preference the fallback scanner has always used: a Persian track first, otherwise
 * the first text track declared by the file.
 */
export function chooseSubtitleTrack(tracks: MkvSubtitleTrack[]): MkvSubtitleTrack | null {
  if (!tracks.length) return null;
  const persian = tracks.find((track) => /^(per|fa|fas|persian)$/i.test(track.language));
  return persian || tracks[0];
}

const ID = {
  SEGMENT: 0x18538067,
  TRACKS: 0x1654ae6b,
  TRACK_ENTRY: 0xae,
  CLUSTER: 0x1f43b675,
  BLOCK_GROUP: 0xa0,
  SIMPLE_BLOCK: 0xa3,
  BLOCK: 0xa1,
  BLOCK_DURATION: 0x9b,
  CLUSTER_TIMESTAMP: 0xe7,
  TRACK_NUMBER: 0xd7,
  TRACK_TYPE: 0x83,
  CODEC_ID: 0x86,
  LANGUAGE: 0x22b59c,
  NAME: 0x536e,
} as const;

const SUBTITLE_TRACK_TYPE = 0x11;
/** Anything bigger than this is never a subtitle field or packet we need to keep. */
const MAX_FIELD_BYTES = 4 * 1024 * 1024;

class ByteQueue {
  private data = new Uint8Array(64 * 1024);
  private start = 0;
  private end = 0;

  get length(): number {
    return this.end - this.start;
  }

  byte(index: number): number {
    return this.data[this.start + index];
  }

  view(index: number, length: number): Uint8Array {
    return this.data.subarray(this.start + index, this.start + index + length);
  }

  push(chunk: Uint8Array): void {
    this.ensure(chunk.length);
    this.data.set(chunk, this.end);
    this.end += chunk.length;
  }

  consume(count: number): void {
    this.start += count;
    if (this.start === this.end) {
      this.start = 0;
      this.end = 0;
    } else if (this.start > this.data.length / 2) {
      this.compact();
    }
  }

  private compact(): void {
    if (this.start === 0) return;
    this.data.copyWithin(0, this.start, this.end);
    this.end -= this.start;
    this.start = 0;
  }

  private ensure(extra: number): void {
    if (this.end + extra <= this.data.length) return;
    this.compact();
    if (this.end + extra <= this.data.length) return;
    let size = this.data.length * 2;
    while (size < this.end + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.data.subarray(0, this.end));
    this.data = next;
  }
}

/** Number of bytes in a vint, read from its first byte. 0 means an invalid vint. */
function leadingLength(first: number): number {
  if (first === 0) return 0;
  let length = 1;
  for (let mask = 0x80; mask > 0; mask >>= 1) {
    if (first & mask) return length;
    length += 1;
  }
  return 0;
}

function readVintValue(queue: ByteQueue, offset: number, length: number): number {
  let value = queue.byte(offset) & (0xff >> length);
  for (let index = 1; index < length; index += 1) {
    value = value * 256 + queue.byte(offset + index);
  }
  return value;
}

function readSignedVintValue(queue: ByteQueue, offset: number, length: number): number {
  const raw = readVintValue(queue, offset, length);
  const bias = Math.pow(2, 7 * length - 1) - 1;
  return raw - bias;
}

function readUnsigned(payload: Uint8Array): number {
  let value = 0;
  for (const byte of payload) value = value * 256 + byte;
  return value;
}

const decoder = new TextDecoder('utf-8', { fatal: false });

function decodeText(payload: Uint8Array): string {
  return decoder.decode(payload).replace(/\u0000+$/g, '').replace(/^\uFEFF/, '').trim();
}

function splitFields(value: string, count: number): string[] {
  const fields: string[] = [];
  let rest = value;
  for (let index = 0; index < count - 1; index += 1) {
    const comma = rest.indexOf(',');
    if (comma < 0) return [];
    fields.push(rest.slice(0, comma));
    rest = rest.slice(comma + 1);
  }
  fields.push(rest);
  return fields;
}

function isTextCodec(codecId: string): boolean {
  return /^S_TEXT\/(ASS|SSA|UTF8|TEXT|WEBVTT)$/i.test(codecId.trim());
}

export class MkvSubtitleScanner {
  readonly tracks: MkvSubtitleTrack[] = [];
  chosenTrack: MkvSubtitleTrack | null = null;

  private readonly queue = new ByteQueue();
  private readonly containers: Array<{ id: number; end: number }> = [];
  private readonly onPacket: (packet: SubtitlePacket) => void;
  private readonly onCluster?: (cluster: MkvClusterInfo) => void;

  private position = 0;
  private skip = 0;
  private current: Partial<MkvSubtitleTrack> & { type?: number } = {};
  private clusterTime = 0;
  private blockDuration = 0;
  private pendingStart = 0;
  private pendingTexts: string[] = [];
  private pending = false;
  private finished = false;

  constructor(options: MkvScannerOptions = {}) {
    this.onPacket = options.onPacket || (() => undefined);
    this.onCluster = options.onCluster;
    if (options.track) {
      this.chosenTrack = options.track;
      this.tracks.push(options.track);
    }
  }

  /** Bytes handed to this scanner that have not been parsed yet. */
  get bufferedBytes(): number {
    return this.queue.length;
  }

  /** Bytes this scanner has consumed since the first pushed chunk. */
  get consumedBytes(): number {
    return this.position;
  }

  push(chunk: Uint8Array): void {
    if (this.finished || !chunk.length) return;
    this.queue.push(chunk);
    this.drain();
  }

  finish(): void {
    this.finished = true;
    this.drain();
    this.flushPending();
    if (!this.chosenTrack) this.chooseTrack();
  }

  private drain(): void {
    let guard = 0;
    for (;;) {
      if (++guard > 5_000_000) {
        throw new Error(`[mkv] subtitle scanner stalled at byte ${this.position}`);
      }
      if (this.skip > 0) {
        const take = Math.min(this.skip, this.queue.length);
        this.advance(take);
        this.skip -= take;
        if (this.skip > 0) return;
      }

      this.closeContainers();
      if (!this.queue.length) return;

      const header = this.peekHeader();
      if (!header) return;
      const { id, size, unknown, length } = header;

      if (id === ID.SIMPLE_BLOCK || id === ID.BLOCK) {
        if (!this.handleBlock(id, size, length)) return;
        continue;
      }

      if (this.isContainer(id)) {
        this.advance(length);
        this.openContainer(id, unknown ? Infinity : this.position + size);
        continue;
      }

      if (unknown || size > MAX_FIELD_BYTES) {
        // Unknown-size leaf fields are not part of the structures we need; drop their header.
        this.advance(length);
        this.skip = unknown ? 0 : size;
        continue;
      }

      if (this.queue.length < length + size) return;
      const payload = this.queue.view(length, size);
      this.advance(length + size);
      this.handleField(id, payload);
    }
  }

  private peekHeader(): { id: number; size: number; unknown: boolean; length: number } | null {
    if (this.queue.length < 2) return null;
    const idLength = leadingLength(this.queue.byte(0));
    if (idLength < 1 || idLength > 4) return null;
    if (this.queue.length < idLength + 1) return null;

    let id = 0;
    for (let index = 0; index < idLength; index += 1) id = id * 256 + this.queue.byte(index);

    const sizeFirst = this.queue.byte(idLength);
    const sizeLength = leadingLength(sizeFirst);
    if (sizeLength < 1) return null;
    if (this.queue.length < idLength + sizeLength) return null;

    let size = sizeFirst & (0xff >> sizeLength);
    let unknown = size === 0xff >> sizeLength;
    for (let index = 1; index < sizeLength; index += 1) {
      const byte = this.queue.byte(idLength + index);
      size = size * 256 + byte;
      unknown = unknown && byte === 0xff;
    }

    return { id, size, unknown, length: idLength + sizeLength };
  }

  private advance(count: number): void {
    if (count <= 0) return;
    this.queue.consume(count);
    this.position += count;
  }

  private closeContainers(): void {
    while (this.containers.length) {
      const top = this.containers[this.containers.length - 1];
      if (this.position < top.end) return;
      this.containers.pop();
      this.containerEnded(top.id);
    }
  }

  private isContainer(id: number): boolean {
    return (
      id === ID.SEGMENT ||
      id === ID.TRACKS ||
      id === ID.TRACK_ENTRY ||
      id === ID.CLUSTER ||
      id === ID.BLOCK_GROUP
    );
  }

  private openContainer(id: number, end: number): void {
    if (id === ID.CLUSTER) {
      // Tracks always precede the clusters, but choosing here also covers muxers that wrap the
      // header differently. Preference (Persian) is decided with every track already known.
      this.chooseTrack();
      // Some muxers leave cluster sizes unknown; a new cluster header then belongs to the parent.
      while (this.containers.length && this.containers[this.containers.length - 1].id === ID.CLUSTER) {
        const top = this.containers[this.containers.length - 1];
        if (top.end !== Infinity) break;
        this.containers.pop();
        this.containerEnded(top.id);
      }
      this.clusterTime = 0;
      this.blockDuration = 0;
    } else if (id === ID.TRACK_ENTRY) {
      this.current = {};
    } else if (id === ID.BLOCK_GROUP) {
      this.flushPending();
      this.blockDuration = 0;
    }
    this.containers.push({ id, end });
  }

  private containerEnded(id: number): void {
    if (id === ID.TRACK_ENTRY) {
      const codec = (this.current.codecId || '').trim();
      const number = Number(this.current.number);
      if (
        this.current.type === SUBTITLE_TRACK_TYPE &&
        isTextCodec(codec) &&
        Number.isFinite(number) &&
        number > 0
      ) {
        this.tracks.push({
          number,
          codecId: codec,
          language: (this.current.language || '').trim(),
          name: (this.current.name || '').trim(),
        });
      }
      this.current = {};
    } else if (id === ID.TRACKS) {
      this.chooseTrack();
    } else if (id === ID.BLOCK_GROUP) {
      this.flushPending();
      this.blockDuration = 0;
    }
  }

  private chooseTrack(): void {
    if (this.chosenTrack) return;
    this.chosenTrack = chooseSubtitleTrack(this.tracks);
  }

  private handleField(id: number, payload: Uint8Array): void {
    switch (id) {
      case ID.CLUSTER_TIMESTAMP:
        this.clusterTime = readUnsigned(payload);
        this.onCluster?.({ timestampMs: this.clusterTime, position: this.position });
        break;
      case ID.BLOCK_DURATION:
        this.blockDuration = readUnsigned(payload);
        break;
      case ID.TRACK_NUMBER:
        this.current.number = readUnsigned(payload);
        break;
      case ID.TRACK_TYPE:
        this.current.type = readUnsigned(payload);
        break;
      case ID.CODEC_ID:
        this.current.codecId = decodeText(payload);
        break;
      case ID.LANGUAGE:
        this.current.language = decodeText(payload);
        break;
      case ID.NAME:
        this.current.name = decodeText(payload);
        break;
      default:
        break;
    }
  }

  private handleBlock(id: number, size: number, headerLength: number): boolean {
    if (!this.chosenTrack || size < 4) {
      this.advance(headerLength);
      this.skip = size;
      return true;
    }
    if (this.queue.length < headerLength + 4) return false;

    const trackLength = leadingLength(this.queue.byte(headerLength));
    if (trackLength < 1 || trackLength > 4) {
      this.advance(headerLength);
      this.skip = size;
      return true;
    }
    if (this.queue.length < headerLength + trackLength + 3) return false;

    const trackNumber = readVintValue(this.queue, headerLength, trackLength);
    if (trackNumber !== this.chosenTrack.number) {
      // Skip the payload without waiting for the (possibly large) video block to arrive.
      this.advance(headerLength);
      this.skip = size;
      return true;
    }
    if (this.queue.length < headerLength + size) return false;

    const timeOffset =
      (this.queue.byte(headerLength + trackLength) << 8) |
      this.queue.byte(headerLength + trackLength + 1);
    const relative = timeOffset & 0x8000 ? timeOffset - 0x10000 : timeOffset;
    const flags = this.queue.byte(headerLength + trackLength + 2);
    const payloadOffset = headerLength + trackLength + 3;
    const frames = this.decodeFrames(headerLength, size, payloadOffset, flags);
    this.advance(headerLength + size);

    const startMs = Math.max(0, this.clusterTime + relative);
    const texts = frames.map((frame) => decodeText(frame)).filter(Boolean);
    if (!texts.length) return true;

    if (id === ID.BLOCK) {
      // A Block only appears inside a BlockGroup; wait for BlockDuration and the group to close.
      this.pending = true;
      this.pendingStart = startMs;
      this.pendingTexts = texts;
    } else {
      this.emitTexts(startMs, this.blockDuration, texts);
    }
    return true;
  }

  /** Splits a block payload into frames, honouring Matroska's three lacing schemes. */
  private decodeFrames(
    base: number,
    size: number,
    payloadOffset: number,
    flags: number
  ): Uint8Array[] {
    const end = base + size;
    const lacing = (flags >> 1) & 0x03;
    if (lacing === 0) return [this.queue.view(payloadOffset, Math.max(0, end - payloadOffset))];

    let offset = payloadOffset;
    const count = this.queue.byte(offset) + 1;
    offset += 1;
    if (count < 1 || count > 256) return [];

    const sizes: number[] = [];
    if (lacing === 2) {
      const each = Math.floor((end - offset) / count);
      for (let index = 0; index < count; index += 1) sizes.push(each);
    } else if (lacing === 1) {
      for (let index = 1; index < count; index += 1) {
        let frameSize = 0;
        for (;;) {
          const byte = this.queue.byte(offset);
          offset += 1;
          frameSize += byte;
          if (byte !== 0xff) break;
          if (offset >= end) return [];
        }
        sizes.push(frameSize);
      }
      sizes.push(Math.max(0, end - offset - sizes.reduce((sum, value) => sum + value, 0)));
    } else {
      const firstLength = leadingLength(this.queue.byte(offset));
      if (firstLength < 1) return [];
      let previous = readVintValue(this.queue, offset, firstLength);
      offset += firstLength;
      sizes.push(previous);
      for (let index = 1; index < count - 1; index += 1) {
        const length = leadingLength(this.queue.byte(offset));
        if (length < 1) return [];
        previous += readSignedVintValue(this.queue, offset, length);
        offset += length;
        sizes.push(previous);
      }
      sizes.push(Math.max(0, end - offset - sizes.reduce((sum, value) => sum + value, 0)));
    }

    const frames: Uint8Array[] = [];
    for (const frameSize of sizes) {
      if (frameSize < 0 || offset + frameSize > end) break;
      frames.push(this.queue.view(offset, frameSize));
      offset += frameSize;
    }
    return frames;
  }

  private emitTexts(startMs: number, durationMs: number, texts: string[]): void {
    for (const text of texts) this.onPacket({ startMs, durationMs, text });
  }

  private flushPending(): void {
    if (!this.pending) return;
    this.emitTexts(this.pendingStart, this.blockDuration, this.pendingTexts);
    this.pending = false;
    this.pendingTexts = [];
  }
}

/** True when a packet carries a full ASS/SSA dialogue line rather than Matroska's field layout. */
function parsePacketText(text: string): string | null {
  const body = text.replace(/^\uFEFF/, '').trim();
  if (!body) return null;

  if (/^dialogue\s*:/i.test(body)) {
    const fields = splitFields(body.slice(body.indexOf(':') + 1).trim(), 10);
    if (fields.length < 10) return null;
    const [, , , style, name, marginL, marginR, marginV, effect, dialogueText] = fields;
    return `Dialogue: ${fields[0]},%START%,%END%,${style},${name},${marginL},${marginR},${marginV},${effect},${dialogueText}`;
  }

  // Matroska ASS packets: ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text.
  const fields = splitFields(body, 9);
  if (fields.length < 9) return null;
  const [, layer, style, name, marginL, marginR, marginV, effect, dialogueText] = fields;
  return `Dialogue: ${layer},%START%,%END%,${style},${name},${marginL},${marginR},${marginV},${effect},${dialogueText}`;
}

const ASS_STYLE_FORMAT =
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';
const ASS_STYLE_LINE =
  'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1';
const ASS_EVENT_FORMAT = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';

function isPlainTextCodec(codecId: string): boolean {
  return /^S_TEXT\/(UTF8|TEXT|WEBVTT)$/i.test(codecId.trim());
}

/**
 * Packages keep their own event timing, so packet timestamps are authoritative; subtitle duration
 * is only present for `BlockGroup` events. Otherwise a cue lasts until the next dialogue starts.
 */
function cueEndMs(packet: SubtitlePacket, next: SubtitlePacket | null): number {
  if (packet.durationMs > 0) return packet.startMs + packet.durationMs;
  if (next && next.startMs > packet.startMs) return next.startMs;
  return packet.startMs + 3000;
}

/**
 * Converts one Matroska subtitle packet into a cue. ASS/SSA payloads go through the shared
 * converter as a one-event document, so the text that reaches the player is exactly the text the
 * tested ASS→SRT path produces.
 */
export function packetToCue(
  codecId: string,
  packet: SubtitlePacket,
  next: SubtitlePacket | null
): SubtitleCue | null {
  const end = cueEndMs(packet, next);

  if (isPlainTextCodec(codecId)) {
    const text = packet.text.trim();
    return text ? { start: packet.startMs, end, text } : null;
  }

  const template = parsePacketText(packet.text);
  if (!template) return null;

  const document = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '',
    '[V4+ Styles]',
    ASS_STYLE_FORMAT,
    ASS_STYLE_LINE,
    '',
    '[Events]',
    ASS_EVENT_FORMAT,
    template
      .replace('%START%', formatAssTime(packet.startMs))
      .replace('%END%', formatAssTime(end)),
  ].join('\n');

  const cues = parseSrt(convertAssToSrt(document));
  return cues.length ? cues[0] : null;
}

/**
 * Incremental packet→cue conversion. One packet is held back so the previous cue can end exactly
 * where the next dialogue starts. This lets the player draw subtitles while the file is still
 * being read instead of waiting for the whole scan to finish.
 */
export class CueStream {
  private readonly codecId: string;
  private readonly onCue: (cue: SubtitleCue) => void;
  private readonly collected: SubtitleCue[] = [];
  private pending: SubtitlePacket | null = null;

  constructor(codecId: string, onCue: (cue: SubtitleCue) => void = () => undefined) {
    this.codecId = codecId;
    this.onCue = onCue;
  }

  get cues(): number {
    return this.collected.length;
  }

  push(packet: SubtitlePacket): void {
    if (this.pending) this.emit(this.pending, packet);
    // A packet that carries its own duration already knows where it ends. Holding it back would
    // hide a subtitle that is on screen right now until the next dialogue happens to arrive,
    // which can be many megabytes away in the file.
    if (packet.durationMs > 0) {
      this.pending = null;
      this.emit(packet, null);
      return;
    }
    this.pending = packet;
  }

  /** Resolves the final held-back packet and returns every cue produced so far. */
  finish(): SubtitleCue[] {
    if (this.pending) this.emit(this.pending, null);
    this.pending = null;
    return this.collected.slice();
  }

  private emit(packet: SubtitlePacket, next: SubtitlePacket | null): void {
    const cue = packetToCue(this.codecId, packet, next);
    if (!cue) return;
    this.collected.push(cue);
    this.onCue(cue);
  }
}

/** Converts a complete packet list; identical to feeding every packet through a `CueStream`. */
export function packetsToCues(codecId: string, packets: SubtitlePacket[]): SubtitleCue[] {
  if (!packets.length) return [];
  const sorted = packets.slice().sort((a, b) => a.startMs - b.startMs);
  const stream = new CueStream(codecId);
  for (const packet of sorted) stream.push(packet);
  return stream.finish();
}
