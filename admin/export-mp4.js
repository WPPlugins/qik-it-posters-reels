// Reel export: draw every frame on a canvas, encode H.264 with WebCodecs, mux MP4 with
// mediabunny. The phase-1 spike's "button 4" path (Chrome + Firefox: constant 30 fps,
// High profile, B-frames muxed). Video only: v1 reels have no sound (decided 2026-12-06).
import { Output, Mp4OutputFormat, BufferTarget, EncodedVideoPacketSource, EncodedPacket } from '../vendor/mediabunny.js';

// High profile at levels 4.0 / 4.2 / 5.1, then Main and Baseline as fallbacks.
const AVC = ['avc1.640028', 'avc1.64002a', 'avc1.640033', 'avc1.4d0028', 'avc1.42e028'];
const BITRATE = 12_000_000;

export const canExportMp4 = () => typeof globalThis.VideoEncoder === 'function' && typeof globalThis.VideoFrame === 'function';

async function pickCodec(width, height, fps) {
  for (const codec of AVC) {
    const { supported } = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: BITRATE, framerate: fps });
    if (supported) return codec;
  }
  return null;
}

// draw(t) paints the frame at t ms onto canvas. Returns a video/mp4 Blob.
export async function encodeMp4({ canvas, draw, durationMs, fps = 30, onProgress = () => {} }) {
  if (!canExportMp4()) throw new Error('This browser cannot encode video (no WebCodecs).');
  const { width, height } = canvas;
  const codec = await pickCodec(width, height, fps);
  if (!codec) throw new Error('This browser has no H.264 encoder.');
  const frames = Math.round((durationMs * fps) / 1000);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const src = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(src, { frameRate: fps });
  await output.start();
  let chain = Promise.resolve();
  let err = null;
  let offset = null; // Firefox shifts every timestamp by +1 frame: rebase on the first (key) packet. 0 in Chrome.
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      let pkt = EncodedPacket.fromEncodedChunk(chunk); // copy now: the chunk is only valid inside this callback
      if (offset === null) offset = pkt.timestamp;
      if (offset) pkt = pkt.clone({ timestamp: pkt.timestamp - offset });
      chain = chain.then(() => src.add(pkt, meta)).catch((e) => { err = err || e; });
    },
    error: (e) => { err = err || e; },
  });
  enc.configure({ codec, width, height, bitrate: BITRATE, bitrateMode: 'variable', framerate: fps, avc: { format: 'avc' } });
  try {
    for (let i = 0; i < frames && !err; i++) {
      draw((i * 1000) / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      while (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
      onProgress(i + 1, frames);
    }
    await enc.flush();
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
  await chain;
  if (err) throw err;
  await output.finalize();
  return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), codec, frames };
}
