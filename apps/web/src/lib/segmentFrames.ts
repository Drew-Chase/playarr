/**
 * Decodes the first frame of each video segment as hls.js hands it to the
 * buffer, so the player can look at pictures it has loaded but not shown yet.
 *
 * hls.js always appends fragmented MP4 (it remuxes MPEG-TS itself), so this
 * only has to read a few MP4 boxes: the decoder settings from the init segment
 * and where the first sample of a fragment sits. The sample goes to a WebCodecs
 * VideoDecoder. Anything unexpected turns the sampler off for good; the caller
 * has other ways to find out what it wants to know.
 */

interface Box {
    type: string;
    /** Where the box starts, header included. */
    start: number;
    /** Where its contents start. */
    body: number;
    end: number;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The boxes that sit side by side between `from` and `to`. */
function boxes(bytes: Uint8Array, from = 0, to = bytes.byteLength): Box[] {
    const dv = view(bytes);
    const found: Box[] = [];
    let at = from;
    while (at + 8 <= to) {
        let size = dv.getUint32(at);
        let body = at + 8;
        if (size === 1) {
            if (at + 16 > to) break;
            size = dv.getUint32(at + 8) * 2 ** 32 + dv.getUint32(at + 12);
            body = at + 16;
        } else if (size === 0) {
            size = to - at;
        }
        if (size < body - at || at + size > to) break;
        const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
        found.push({type, start: at, body, end: at + size});
        at += size;
    }
    return found;
}

const child = (bytes: Uint8Array, parent: Box, type: string) => boxes(bytes, parent.body, parent.end).find(b => b.type === type);

/** Sample entries that carry a decoder record, and the box it is in. */
const DECODER_RECORDS: Record<string, string> = {avcC: "avc1", hvcC: "hvc1", av1C: "av01", vpcC: "vp09"};

export interface VideoTrackInfo {
    trackId: number;
    /** The contents of avcC, hvcC and the like: what VideoDecoder calls `description`. */
    description: Uint8Array;
    /** A codec string for H.264, which the record spells out; others come from the player. */
    codec: string | null;
    width: number;
    height: number;
}

/** The video track of an init segment, or null when there is none to read. */
export function readInit(bytes: Uint8Array): VideoTrackInfo | null {
    const moov = boxes(bytes).find(b => b.type === "moov");
    if (!moov) return null;
    const dv = view(bytes);
    for (const trak of boxes(bytes, moov.body, moov.end).filter(b => b.type === "trak")) {
        const tkhd = child(bytes, trak, "tkhd");
        const mdia = child(bytes, trak, "mdia");
        const hdlr = mdia && child(bytes, mdia, "hdlr");
        if (!tkhd || !mdia || !hdlr || hdlr.body + 12 > hdlr.end) continue;
        const handler = String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12));
        if (handler !== "vide") continue;
        const minf = child(bytes, mdia, "minf");
        const stbl = minf && child(bytes, minf, "stbl");
        const stsd = stbl && child(bytes, stbl, "stsd");
        if (!stsd) continue;
        // stsd: version and flags, entry count, then the sample entries
        const entry = boxes(bytes, stsd.body + 8, stsd.end)[0];
        if (!entry || entry.body + 78 > entry.end) continue;
        const width = dv.getUint16(entry.body + 24);
        const height = dv.getUint16(entry.body + 26);
        // A visual sample entry has 78 bytes of its own before its boxes
        const record = boxes(bytes, entry.body + 78, entry.end).find(b => b.type in DECODER_RECORDS);
        if (!record) continue;
        const description = bytes.slice(record.body, record.end);
        const trackId = dv.getUint32(tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12));
        const codec = record.type === "avcC" && description.length >= 4
            ? `avc1.${[1, 2, 3].map(i => description[i].toString(16).padStart(2, "0")).join("")}`
            : null;
        return {trackId, description, codec, width, height};
    }
    return null;
}

/** The first sample of the track's first fragment in `bytes`, when it is a keyframe. */
export function readFirstSample(bytes: Uint8Array, trackId: number): Uint8Array | null {
    const dv = view(bytes);
    for (const moof of boxes(bytes).filter(b => b.type === "moof")) {
        for (const traf of boxes(bytes, moof.body, moof.end).filter(b => b.type === "traf")) {
            const tfhd = child(bytes, traf, "tfhd");
            const trun = child(bytes, traf, "trun");
            if (!tfhd || !trun) continue;
            const tfFlags = dv.getUint32(tfhd.body) & 0xffffff;
            if (dv.getUint32(tfhd.body + 4) !== trackId) continue;
            let at = tfhd.body + 8;
            let base = moof.start;
            if (tfFlags & 0x1) {
                base = dv.getUint32(at) * 2 ** 32 + dv.getUint32(at + 4);
                at += 8;
            }
            if (tfFlags & 0x2) at += 4;
            if (tfFlags & 0x8) at += 4;
            let size = 0;
            if (tfFlags & 0x10) {
                size = dv.getUint32(at);
                at += 4;
            }
            let flags = tfFlags & 0x20 ? dv.getUint32(at) : 0;

            const trFlags = dv.getUint32(trun.body) & 0xffffff;
            if (dv.getUint32(trun.body + 4) === 0) continue;
            at = trun.body + 8;
            // Without a data offset the samples follow the fragment's header
            let offset = moof.end - moof.start + 8;
            if (trFlags & 0x1) {
                offset = dv.getInt32(at);
                at += 4;
            }
            if (trFlags & 0x4) {
                flags = dv.getUint32(at);
                at += 4;
            }
            if (trFlags & 0x100) at += 4;
            if (trFlags & 0x200) {
                size = dv.getUint32(at);
                at += 4;
            }
            if (trFlags & 0x400 && !(trFlags & 0x4)) flags = dv.getUint32(at);
            // sample_is_non_sync_sample: a frame that needs earlier ones
            if (flags & 0x10000) return null;
            const from = base + offset;
            if (!size || from < 0 || from + size > bytes.byteLength) return null;
            return bytes.subarray(from, from + size);
        }
    }
    return null;
}

export interface SegmentSampler {
    /** What the player says the video track is; `initSegment` when it has one. */
    codecs(codec: string | undefined, initSegment: Uint8Array | undefined): void;
    /** Bytes about to be appended to the buffer, and where their fragment starts (seconds). */
    append(data: Uint8Array, start: number): void;
    stop(): void;
}

/**
 * A sampler that calls `onFrame` with the first frame of each segment (close
 * the frame when done with it), or null where the browser has no VideoDecoder.
 */
export function createSegmentSampler(onFrame: (frame: VideoFrame, start: number) => void): SegmentSampler | null {
    if (typeof VideoDecoder === "undefined" || typeof EncodedVideoChunk === "undefined") return null;

    let stopped = false;
    let track: VideoTrackInfo | null = null;
    let playerCodec: string | undefined;
    let decoder: VideoDecoder | null = null;
    /** One decode at a time: each waits for the one before it. */
    let chain: Promise<void> = Promise.resolve();

    const stop = () => {
        stopped = true;
        try {
            if (decoder && decoder.state !== "closed") decoder.close();
        } catch {
            // already closed
        }
        decoder = null;
    };

    const configure = async (info: VideoTrackInfo) => {
        const codec = info.codec ?? playerCodec;
        if (!codec) return stop();
        const config: VideoDecoderConfig = {
            codec,
            description: info.description,
            codedWidth: info.width || undefined,
            codedHeight: info.height || undefined,
            optimizeForLatency: true,
        };
        const support = await VideoDecoder.isConfigSupported(config);
        if (stopped) return;
        if (!support.supported) return stop();
        decoder = new VideoDecoder({
            output: frame => {
                // The timestamp is the segment's start, as given to decode() below
                if (stopped) frame.close();
                else onFrame(frame, frame.timestamp / 1e6);
            },
            error: stop,
        });
        decoder.configure(config);
    };

    const useInit = (bytes: Uint8Array) => {
        const info = readInit(bytes);
        if (!info) return;
        track = info;
        // A new init segment means new decoder settings
        const old = decoder;
        decoder = null;
        chain = chain.then(async () => {
            try {
                if (old && old.state !== "closed") old.close();
            } catch {
                // already closed
            }
            if (!stopped) await configure(info);
        }).catch(stop);
    };

    return {
        codecs(codec, initSegment) {
            if (stopped) return;
            playerCodec = codec ?? playerCodec;
            try {
                if (initSegment) useInit(initSegment);
            } catch {
                stop();
            }
        },
        append(data, start) {
            if (stopped) return;
            try {
                if (boxes(data).some(b => b.type === "moov")) useInit(data);
                if (!track) return;
                const sample = readFirstSample(data, track.trackId);
                if (!sample) return;
                // The player reuses its bytes after the append: keep our own
                const bytes = sample.slice();
                chain = chain.then(async () => {
                    if (stopped || !decoder || decoder.state !== "configured") return;
                    decoder.decode(new EncodedVideoChunk({type: "key", timestamp: Math.round(start * 1e6), data: bytes}));
                    // Decoders hold frames back for reordering; a flush hands this one over now
                    await decoder.flush();
                }).catch(stop);
            } catch {
                stop();
            }
        },
        stop,
    };
}
