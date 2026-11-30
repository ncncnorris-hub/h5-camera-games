// Records a canvas (plus an optional audio track) with MediaRecorder.

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function pickMime() {
  if (!window.MediaRecorder?.isTypeSupported || !HTMLCanvasElement.prototype.captureStream) return null;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) || null;
}

export function extensionFor(mime) {
  if (mime.startsWith('video/mp4')) return 'mp4';
  if (mime.startsWith('video/webm')) return 'webm';
  return 'jpg';
}

export function startRecording(canvas, audioTrack, mime) {
  const videoStream = canvas.captureStream(30);
  const tracks = [...videoStream.getVideoTracks(), ...(audioTrack ? [audioTrack] : [])];
  const rec = new MediaRecorder(new MediaStream(tracks), {
    mimeType: mime,
    videoBitsPerSecond: 4_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const done = new Promise((resolve, reject) => {
    rec.onstop = () => {
      videoStream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: rec.mimeType || mime }));
    };
    rec.onerror = (e) => reject(e.error || new Error('MediaRecorder error'));
  });
  rec.start(250);
  return {
    stop() {
      if (rec.state !== 'inactive') rec.stop();
      return done;
    },
    cancel() {
      rec.ondataavailable = null;
      if (rec.state !== 'inactive') rec.stop();
      done.catch(() => {});
    },
  };
}
