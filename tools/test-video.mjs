// Video sampling plan: centres, clamping, caps and frame-size budget.
import { planVideoFrames, videoFrameSize, videoPixelBudget, VIDEO_MAX_FRAMES, VIDEO_TOTAL_PIXELS } from '../js/video-import.js';

const failures = [];
const check = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`); };

const plan = planVideoFrames({ duration: 10, fps: 12, start: 2, end: 8, maxFrames: 120 });
check('samples at the requested fps', plan.requested === 72 && plan.count === 72, JSON.stringify(plan));
check('times stay inside the trim', plan.times[0] > 2 && plan.times.at(-1) < 8,
  JSON.stringify([plan.times[0], plan.times.at(-1)]));
check('times are evenly spaced', Math.abs((plan.times[1] - plan.times[0]) - plan.interval) < 1e-9);
check('first sample is the slice centre', Math.abs(plan.times[0] - (2 + plan.interval / 2)) < 1e-9);

const capped = planVideoFrames({ duration: 60, fps: 30, maxFrames: 120 });
check('max frames caps the count', capped.count === 120 && capped.requested === 1800, JSON.stringify([capped.count, capped.requested]));
check('capped plan keeps the whole trim at the real playback rate',
  Math.abs(capped.effectiveFps - 2) < 1e-9, JSON.stringify(capped.effectiveFps));
const huge = planVideoFrames({ duration: 60, fps: 240, maxFrames: 9999 });
check('frame cap is hard', huge.count === VIDEO_MAX_FRAMES && huge.fps === 60 && huge.maxFrames === VIDEO_MAX_FRAMES,
  JSON.stringify(huge));
check('hard frame cap reports its real playback rate',
  Math.abs(huge.effectiveFps - 10) < 1e-9, JSON.stringify(huge.effectiveFps));
check('uncapped playback equals the requested rate',
  Math.abs(plan.effectiveFps - plan.fps) < 1e-9, JSON.stringify([plan.effectiveFps, plan.fps]));
check('fps floor', planVideoFrames({ duration: 1, fps: 0.1 }).fps === 1);
check('fps ceiling', planVideoFrames({ duration: 1, fps: 999 }).fps === 60);

const clamped = planVideoFrames({ duration: 5, start: -3, end: 99, fps: 4 });
check('trim clamps to the video', clamped.start === 0 && clamped.end === 5 && clamped.count === 20, JSON.stringify(clamped));
const tail = planVideoFrames({ duration: 5, start: 2, end: 2.5, fps: 2 });
check('short tail still samples', tail.count === 1 && tail.times[0] === 2.25, JSON.stringify(tail));
check('short tail keeps the requested rate', Math.abs(tail.effectiveFps - 2) < 1e-9, JSON.stringify(tail.effectiveFps));

for (const [label, args, code] of [
  ['zero duration', { duration: 0 }, 'PIXELMILL_VIDEO_DURATION'],
  ['unknown duration', { duration: Infinity }, 'PIXELMILL_VIDEO_DURATION'],
  ['empty trim', { duration: 5, start: 4, end: 4 }, 'PIXELMILL_VIDEO_RANGE_ORDER'],
  ['reversed trim', { duration: 5, start: 4, end: 2 }, 'PIXELMILL_VIDEO_RANGE_ORDER'],
  ['too short for fps', { duration: 5, start: 1, end: 1.01, fps: 60 }, 'PIXELMILL_VIDEO_RANGE_SHORT'],
]) {
  let error = null;
  try { planVideoFrames(args); } catch (caught) { error = caught; }
  check(`${label} is refused`, Boolean(error), String(error?.message || ''));
  check(`${label} carries a stable code`, error?.code === code, String(error?.code));
}
let noSize = null;
try { videoFrameSize(0, 100); } catch (error) { noSize = error; }
check('missing video size is refused with a code', noSize?.code === 'PIXELMILL_VIDEO_SIZE', String(noSize?.code));

const size = videoFrameSize(3840, 2160, 1024);
check('video frame downscales to the max side', size.w === 1024 && size.h === 576, JSON.stringify(size));
const small = videoFrameSize(320, 240, 1024);
check('small video is not upscaled', small.w === 320 && small.h === 240 && small.scale === 1, JSON.stringify(small));
const square = videoFrameSize(100, 50, 40);
check('aspect ratio preserved', square.w === 40 && square.h === 20, JSON.stringify(square));

const budget = videoPixelBudget(512, 512, 120);
check('budget accepts 120 frames at 512', budget.fits && budget.pixels === 31_457_280, JSON.stringify(budget));
check('budget rejects huge batches', videoPixelBudget(1024, 1024, 600).fits === false);
check('budget limit is exposed', budget.limit === VIDEO_TOTAL_PIXELS);

if (failures.length) {
  console.error(`video: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('video: sampling plan, clamping, caps, effective playback fps and frame budget verified');
