// ROSE 0: the ROSE 1 map with three well-spaced aircraft and no conflicts, for learning the phraseology.
import rose from './rose1.js';

export default {
  id: 'rose0',
  name: 'ROSE 0',
  level: 'intro',
  brief: 'Three aircraft, no conflicts. Practise the flow: answer each initial call with your unit ("…, Rose Radar, radar contact"), give the level change shown on the strip, and transfer each aircraft before it leaves. Use ×2/×4 between calls.',
  station: rose.station, freq: rose.freq, radius: rose.radius, fixes: rose.fixes, airways: rose.airways,
  readbackErrors: 0.05,
  flights: [
    { t: 0, cs: 'TVS4KP', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['GPZ', 'CAP', 'KLF'], fl: 300, spd: 300, exitFl: 300, next: ['Prague Radar', '127.125'], voice: 'ash', accent: 'Czech' },
    { t: 60, cs: 'AUA63K', tel: 'Austrian', type: 'A320', perf: 'jet', route: ['ERL', 'CAP', 'WGM'], fl: 280, spd: 290, exitFl: 240, next: ['Vienna Radar', '134.440'], voice: 'onyx', accent: 'Austrian German' },
    { t: 120, cs: 'LOT3NC', tel: 'LOT', type: 'E195', perf: 'jet', route: ['KSC', 'CAP', 'BAY'], fl: 190, spd: 280, exitFl: 210, next: ['Bratislava Radar', '132.350'], voice: 'echo', accent: 'Polish' },
  ],
};
