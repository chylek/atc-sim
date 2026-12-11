// TERA APP: approach control. Arrivals from three directions to runway 24 (ILS), departures out via DWA.
// Below the transition altitude (5000 ft) levels are altitudes on QNH; 3 NM radar separation.
export default {
  id: 'teraapp',
  name: 'TERA APP',
  level: 'hard',
  kind: 'approach',
  brief: 'You are Tera Approach. Vector arrivals off their IAF (KOT, BEX) onto the runway 24 localizer at about 30°, descend them to 4000 ft (QNH 1013), "cleared ILS approach runway 24", then hand them to Tera Tower 118.100. Uncleared arrivals hold at the IAF and divert after 7 minutes. Departures call climbing to 5000 ft: climb them and send them to Tera Radar at DWA-WIL. 3 NM separation.',
  station: 'Tera Approach',
  freq: '119.350',
  radius: 35,
  ta: 5000,
  sepNm: 3,
  airport: { name: 'Tera', elev: 1000, missed: 4000, tower: ['Tera Tower', '118.100'], runways: [{ id: '24', thr: [0, 0], hdg: 240 }] },
  fixes: {
    NOR: [0, 33], EVA: [33, 0], SUD: [0, -33], KOT: [6, 16], BEX: [16, -4], LIP: [6.9, 4], DWA: [-13, -7.5], WIL: [-33, -6],
  },
  airways: [['NOR', 'KOT'], ['EVA', 'BEX'], ['SUD', 'BEX'], ['DWA', 'WIL']],
  flights: [
    { t: 0, cs: 'TVS82A', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['NOR', 'KOT'], land: '24', fl: 120, spd: 280, voice: 'ash', accent: 'Czech' },
    { t: 60, cs: 'DLH2RT', tel: 'Lufthansa', type: 'A320', perf: 'jet', route: ['EVA', 'BEX'], land: '24', fl: 110, spd: 270, voice: 'onyx', accent: 'German' },
    { t: 120, cs: 'RYR5PD', tel: 'Ryanair', type: 'B738', perf: 'jet', route: ['DWA', 'WIL'], depart: '24', fl: 50, spd: 250, exitFl: 150, next: ['Tera Radar', '127.350'], voice: 'sage', accent: 'Irish' },
    { t: 150, cs: 'EZY71C', tel: 'Easy', type: 'A320', perf: 'jet', route: ['SUD', 'BEX'], land: '24', fl: 130, spd: 270, voice: 'coral', accent: 'British' },
    { t: 240, cs: 'AUA9KS', tel: 'Austrian', type: 'DH8D', perf: 'prop', route: ['NOR', 'KOT'], land: '24', fl: 110, spd: 220, voice: 'echo', accent: 'Austrian German' },
    { t: 330, cs: 'WZZ1EV', tel: 'Wizzair', type: 'A21N', perf: 'jet', route: ['EVA', 'BEX'], land: '24', fl: 140, spd: 280, voice: 'verse', accent: 'Hungarian' },
    { t: 420, cs: 'LOT4FD', tel: 'LOT', type: 'E195', perf: 'jet', route: ['DWA', 'WIL'], depart: '24', fl: 50, spd: 250, exitFl: 170, next: ['Tera Radar', '127.350'], voice: 'ballad', accent: 'Polish' },
  ],
};
