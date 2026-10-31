import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
import {
  renderSavedVideo,
  assertSavedVideoCurrent,
} from '@/features/video/services/production-video';
import { run, ffmpegBin, probe } from '@/features/video/services/ffmpeg';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-six-saved-scenes-'));
const previousDataDir = process.env.CORA_DATA_DIR;
process.env.CORA_DATA_DIR = path.join(dir, 'synthetic-data');
after(() => {
  rmSync(dir, { recursive: true, force: true });
  if (previousDataDir === undefined) delete process.env.CORA_DATA_DIR;
  else process.env.CORA_DATA_DIR = previousDataDir;
});
const sha = (x: Uint8Array) => createHash('sha256').update(x).digest('hex');
function wav() {
  const rate = 8000,
    b = Buffer.alloc(44 + rate * 2);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++)
    b.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return b;
}
function unzip(x: Uint8Array) {
  const b = Buffer.from(x),
    out: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const n = b.readUInt16LE(i + 26),
      e = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      name = b.subarray(i + 30, i + 30 + n).toString(),
      start = i + 30 + n + e;
    out[name] = b.subarray(start, start + size);
    i = start + size;
  }
  assert.equal(b.readUInt32LE(i), 0x02014b50);
  return out;
}
test('RF049 six saved cards keep decoded order and 18 seconds with saved music across all six scenes', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('six-scene@synthetic.test', 'synthetic-password');
    const c = s.clients.save(u.id, {
      name: '합성 여섯 장',
      audience: '검수',
      goal: '순서와 길이',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
    const colors = ['#d03030', '#30c040', '#3050d0', '#d0b030', '#b040c0', '#30b0c0'];
    const draft = {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      design: {
        ratio: '9:16' as const,
        template: 'minimal' as const,
        font: 'sans' as const,
        textScale: 1,
      },
      backgroundAudio: {
        name: '합성 440Hz',
        license: '직접 생성한 시험 PCM',
        data: 'data:audio/wav;base64,' + wav().toString('base64'),
        volume: 0.25,
        fadeOut: 2,
      },
      slides: colors.map((fill, i) => ({
        id: 'scene-' + (i + 1),
        headline: '합성 장면 ' + (i + 1),
        body: '저장 순서 ' + (i + 1),
        seconds: 3,
        subtitle: '합성 자막 ' + (i + 1),
        layers: [
          {
            id: 'marker-' + i,
            type: 'shape' as const,
            x: 850,
            y: 1600,
            w: 180,
            h: 180,
            z: 70,
            fill,
            radius: 0,
          },
        ],
      })),
    };
    const p = s.save(u.id, draft)!,
      source = productionVideoSource(s, u.id, c.id, p.id, 1);
    assert.equal(source.totalSeconds, 18);
    assert.deepEqual(
      source.scenes.map(x => [x.id, x.start, x.end]),
      colors.map((_, i) => ['scene-' + (i + 1), i * 3, (i + 1) * 3])
    );
    const before = JSON.stringify(s.get(u.id, p.id)),
      out = await renderSavedVideo(source, u.id),
      files = unzip(out.bytes);
    writeFileSync(path.join(dir, 'six-scenes.zip'), out.bytes);
    const mp4 = path.join(dir, 'six-scenes.mp4');
    writeFileSync(mp4, files['video.mp4']);
    assert.deepEqual(Object.keys(files), [
      'video.mp4',
      'subtitles.srt',
      'caption.txt',
      'manifest.json',
      'README.txt',
    ]);
    const media = await probe(mp4);
    assert.equal(media.duration, 18);
    assert.equal(media.width, 1080);
    assert.equal(media.height, 1920);
    assert.equal(media.hasAudio, true);
    assert.deepEqual(media.subtitleLanguages, ['kor']);
    assert.equal(files['subtitles.srt'].toString(), source.subtitles);
    assert.equal(files['caption.txt'].toString(), source.caption);
    for (const e of out.manifest.files) {
      assert.equal(files[e.name].length, e.bytes);
      assert.equal(sha(files[e.name]), e.sha256);
    }
    assert.equal(out.manifest.audio?.sha256, sha(wav()));
    assert.equal(out.manifest.audio?.volume, 0.25);
    assert.equal(out.manifest.audio?.fadeOut, 2);
    const observations = [];
    for (let i = 0; i < 6; i++) {
      const sample = path.join(dir, 'marker-' + (i + 1) + '.rgb');
      await run(
        ffmpegBin(),
        [
          '-v',
          'error',
          '-ss',
          String(i * 3 + 1.5),
          '-i',
          mp4,
          '-frames:v',
          '1',
          '-vf',
          'crop=100:100:890:1640',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          '-y',
          sample,
        ],
        { failMessage: 'six-scene decode failed' }
      );
      const bytes = readFileSync(sample);
      assert.equal(bytes.length, 30000);
      const avg = [0, 0, 0];
      for (let n = 0; n < bytes.length; n++) avg[n % 3] += bytes[n];
      for (let k = 0; k < 3; k++) avg[k] /= 10000;
      const expected = [1, 3, 5].map(k => parseInt(colors[i].slice(k, k + 2), 16));
      assert.ok(
        avg.every((v, k) => Math.abs(v - expected[k]) < 8),
        'decoded scene ' + (i + 1) + ' marker ' + avg + ' expected ' + expected
      );
      observations.push({
        scene: i + 1,
        time: i * 3 + 1.5,
        expectedRGB: expected,
        decodedMeanRGB: avg,
      });
    }
    const rms = async (start: number) => {
      const x = await run(
        ffmpegBin(),
        [
          '-v',
          'info',
          '-ss',
          String(start),
          '-i',
          mp4,
          '-t',
          '0.2',
          '-vn',
          '-af',
          'astats=metadata=1:reset=0',
          '-f',
          'null',
          '-',
        ],
        { failMessage: 'six-scene audio decode failed' }
      );
      const m = /RMS level dB:\s*(-?[\d.]+)/.exec(x.stderr);
      assert.ok(m);
      return Number(m[1]);
    };
    const audio: number[] = [];
    for (let i = 0; i < 6; i++) audio.push(await rms(i * 3 + 1.5));
    const end = await rms(17.8);
    assert.ok(audio.every(x => Number.isFinite(x) && x > -40));
    assert.ok(audio.slice(1, 5).every(x => Math.abs(x - audio[0]) < 2));
    assert.ok(end < audio[0] - 10);
    assertSavedVideoCurrent(s, u.id, source, () => u.id);
    assert.equal(JSON.stringify(s.get(u.id, p.id)), before);
    assert.deepEqual(readdirSync(path.join(dir, 'synthetic-data', 'videos', u.id)), []);
  } finally {
    s.close();
  }
});
