// ROSE 3: emergencies on the ROSE map.
import rose from './rose1.js';

export default {
  id: 'rose3',
  name: 'ROSE 3',
  level: 'hard',
  brief: 'Emergencies. Expect a MAYDAY (emergency descent through the traffic below), a PAN PAN medical asking for a direct, and an aircraft that goes silent (squawk 7600) head-on with other traffic at its level: you can only move the others. Acknowledge distress calls ("roger MAYDAY") and keep everyone else clear.',
  station: rose.station, freq: rose.freq, radius: rose.radius, fixes: rose.fixes, airways: rose.airways,
  readbackErrors: 0.05,
  flights: [
    { t: 0, cs: 'DLH5TK', tel: 'Lufthansa', type: 'A320', perf: 'jet', route: ['GPZ', 'CAP', 'KLF'], fl: 290, spd: 270, exitFl: 290, next: ['Prague Radar', '127.125'], voice: 'onyx', accent: 'German' },
    { t: 60, cs: 'TVS7EM', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['GPZ', 'CAP', 'KLF'], fl: 350, spd: 300, exitFl: 350, next: ['Prague Radar', '127.125'], voice: 'ash', accent: 'Czech', emergency: { after: 90, kind: 'decompression' } },
    { t: 60, cs: 'RYR3MD', tel: 'Ryanair', type: 'B738', perf: 'jet', route: ['LEG', 'CAP', 'VOK'], fl: 370, spd: 300, exitFl: 370, next: ['Prague Radar', '127.125'], voice: 'sage', accent: 'Irish', emergency: { after: 150, kind: 'medical' } },
    { t: 100, cs: 'MTL404', tel: 'Mitavia', type: 'SF34', perf: 'prop', route: ['KSC', 'CAP', 'BAY'], fl: 210, spd: 240, exitFl: 210, next: ['Bratislava Radar', '132.350'], voice: 'echo', accent: 'Latvian', emergency: { after: 90, kind: 'radio' } },
    { t: 160, cs: 'AUA77F', tel: 'Austrian', type: 'A320', perf: 'jet', route: ['BAY', 'CAP', 'KSC'], fl: 210, spd: 280, exitFl: 230, next: ['Munich Radar', '129.100'], voice: 'verse', accent: 'Austrian German' },
    { t: 220, cs: 'EZY88LK', tel: 'Easy', type: 'A320', perf: 'jet', route: ['NIT', 'CAP', 'FWE'], fl: 330, spd: 280, exitFl: 350, next: ['Prague Radar', '127.125'], voice: 'coral', accent: 'British' },
  ],
};
