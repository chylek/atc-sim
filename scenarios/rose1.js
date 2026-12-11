// ROSE 1: a star of airways through CAP. Coordinates in NM from CAP (x east, y north),
// taken off the original 2015 aPP radar screen. All names are fictional.
export default {
  id: 'rose1',
  name: 'ROSE 1',
  level: 'medium',
  brief: 'Seven aircraft cross the sector through CAP. Two pairs are set up to lose separation over CAP: TVS024/DLH3KM at FL250 and MTL572/TVS719 head-on at FL170. Get everyone to their exit level and hand them over.',
  station: 'Rose Radar',
  freq: '128.475',
  radius: 45, // sector boundary, NM from CAP
  airways: ['ERL', 'FWE', 'KLF', 'BAY', 'LEG', 'NIT', 'WGM', 'CDA', 'LDZ', 'KSC', 'GPZ', 'VOK'].map(f => ['CAP', f]),
  fixes: {
    CAP: [0, 0],
    ERL: [0, 40], FWE: [20, 35], KLF: [35, 20], BAY: [40, 0], LEG: [35, -20], NIT: [20, -35],
    WGM: [0, -40], CDA: [-20, -35], LDZ: [-35, -20], KSC: [-40, 0], GPZ: [-35, 20], VOK: [-20, 35],
    WUR: [0, 9], OKC: [15, 26], MDF: [14, 0], HAM: [0, -21], BKD: [-23, -13],
  },
  // t = sim seconds after start when the aircraft appears 10 NM outside its entry fix.
  // fl/spd = entry level and speed; exitFl = level it must leave the sector at.
  // perf: jet | prop | light. accent/voice drive the pilot's TTS voice.
  // tel = telephony designator, all checked against FAA JO 7340.2P (2026-12-11): SKYTRAVEL = Smartwings (TVS),
  // LUFTHANSA, MITAVIA = RAF-Avia (Latvian Saab 340 operator), RYANAIR, EASY = easyJet UK. Czech Airlines (CSA-LINES)
  // stopped flying in October 2024, so the Czech traffic is Smartwings.
  flights: [
    { t: 0, cs: 'TVS024', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['GPZ', 'CAP', 'KLF'], fl: 250, spd: 280, exitFl: 150, next: ['Prague Radar', '127.125'], voice: 'ash', accent: 'Czech' },
    { t: 40, cs: 'DLH3KM', tel: 'Lufthansa', type: 'A321', perf: 'jet', route: ['ERL', 'CAP', 'WGM'], fl: 250, spd: 290, exitFl: 120, next: ['Vienna Radar', '134.440'], voice: 'onyx', accent: 'German' },
    { t: 30, cs: 'MTL572', tel: 'Mitavia', type: 'SF34', perf: 'prop', route: ['KSC', 'CAP', 'BAY'], fl: 170, spd: 240, exitFl: 170, next: ['Bratislava Radar', '132.350'], voice: 'echo', accent: 'Latvian' },
    { t: 90, cs: 'TVS719', tel: 'Skytravel', type: 'B38M', perf: 'jet', route: ['BAY', 'CAP', 'KSC'], fl: 170, spd: 280, exitFl: 190, next: ['Munich Radar', '129.100'], voice: 'verse', accent: 'Czech' },
    { t: 0, cs: 'OKHUA', tel: '', type: 'C172', perf: 'light', route: ['VOK', 'ERL'], fl: 70, spd: 125, exitFl: 70, next: ['Brno Information', '119.000'], voice: 'ballad', accent: 'Czech, private pilot' },
    { t: 180, cs: 'RYR2AB', tel: 'Ryanair', type: 'B738', perf: 'jet', route: ['LEG', 'CAP', 'VOK'], fl: 290, spd: 300, exitFl: 290, next: ['Prague Radar', '127.125'], voice: 'sage', accent: 'Irish' },
    { t: 200, cs: 'EZY45TR', tel: 'Easy', type: 'A320', perf: 'jet', route: ['NIT', 'CAP', 'FWE'], fl: 190, spd: 280, exitFl: 270, next: ['Prague Radar', '127.125'], voice: 'coral', accent: 'British' },
  ],
};
