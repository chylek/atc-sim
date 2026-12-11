// ROSE 2: the ROSE map with weather, a temporary reserved area and pilot requests.
import rose from './rose1.js';

export default {
  id: 'rose2',
  name: 'ROSE 2',
  level: 'medium',
  brief: 'A thunderstorm drifts across the GPZ-CAP airway (pilots will ask to deviate), TRA LKT5 over CAP-BAY is active FL000-245 from 04:00, and traffic leaving via KLF must be at or below FL260 there. Expect pilots to ask for directs and levels: approve or refuse.',
  station: rose.station, freq: rose.freq, radius: rose.radius, fixes: rose.fixes, airways: rose.airways,
  areas: [{ name: 'LKT5', kind: 'TRA', poly: [[12, -6], [31, -6], [31, 6], [12, 6]], floor: 0, ceiling: 245, from: 240, to: 1500 }],
  weather: [{ name: 'CB1', x: -20, y: 11, r: 4, top: 380, drift: [6, -2] }],
  constraints: [{ fix: 'KLF', maxFl: 260 }],
  flights: [
    { t: 0, cs: 'TVS5RE', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['GPZ', 'CAP', 'KLF'], fl: 270, spd: 290, exitFl: 260, next: ['Prague Radar', '127.125'], voice: 'ash', accent: 'Czech', requests: [{ after: 200, kind: 'direct', value: 'KLF' }] },
    { t: 30, cs: 'MTL211', tel: 'Mitavia', type: 'SF34', perf: 'prop', route: ['KSC', 'CAP', 'BAY'], fl: 230, spd: 240, exitFl: 230, next: ['Bratislava Radar', '132.350'], voice: 'echo', accent: 'Latvian' },
    { t: 60, cs: 'RYR8QK', tel: 'Ryanair', type: 'B738', perf: 'jet', route: ['LEG', 'CAP', 'VOK'], fl: 330, spd: 300, exitFl: 350, next: ['Prague Radar', '127.125'], voice: 'sage', accent: 'Irish', requests: [{ after: 90, kind: 'level', value: 350 }] },
    { t: 90, cs: 'EWG4LP', tel: 'Eurowings', type: 'A320', perf: 'jet', route: ['ERL', 'CAP', 'WGM'], fl: 290, spd: 280, exitFl: 250, next: ['Vienna Radar', '134.440'], voice: 'onyx', accent: 'German' },
    { t: 150, cs: 'AUA31B', tel: 'Austrian', type: 'E195', perf: 'jet', route: ['BAY', 'CAP', 'KSC'], fl: 260, spd: 280, exitFl: 280, next: ['Munich Radar', '129.100'], voice: 'verse', accent: 'Austrian German' },
  ],
};
