// TERA 3: an arrival funnel. Four inbound streams merge at MEL and must leave over TOR at FL100, at least
// 5 NM apart, for Tera Approach. One departure climbs out against the stream.
export default {
  id: 'tera3',
  name: 'TERA 3',
  level: 'hard',
  brief: 'Arrivals from four directions merge at MEL and exit at TOR at FL100. Descend early (a jet needs ~50 NM to lose 20 000 ft) and use speed and headings to space everyone at least 5 NM apart. The RYR departure climbs north through the arriving stream.',
  station: 'Tera Radar',
  freq: '127.350',
  radius: 45,
  fixes: {
    TOR: [0, -42], MEL: [0, -18], VAD: [0, 8],
    WIL: [-42, 10], NOR: [-20, 39], OSK: [20, 39], EBA: [42, 10],
  },
  airways: [['WIL', 'MEL', 'TOR'], ['NOR', 'VAD', 'MEL'], ['OSK', 'VAD'], ['EBA', 'MEL']],
  flights: [
    { t: 0, cs: 'TVS71P', tel: 'Skytravel', type: 'B738', perf: 'jet', route: ['NOR', 'VAD', 'MEL', 'TOR'], fl: 270, spd: 290, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'ash', accent: 'Czech' },
    { t: 50, cs: 'DLH9EJ', tel: 'Lufthansa', type: 'A320', perf: 'jet', route: ['OSK', 'VAD', 'MEL', 'TOR'], fl: 290, spd: 290, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'onyx', accent: 'German' },
    { t: 120, cs: 'AFR35LK', tel: 'Airfrans', type: 'A319', perf: 'jet', route: ['WIL', 'MEL', 'TOR'], fl: 250, spd: 280, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'verse', accent: 'French' },
    { t: 190, cs: 'EZY82QW', tel: 'Easy', type: 'A320', perf: 'jet', route: ['EBA', 'MEL', 'TOR'], fl: 240, spd: 280, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'coral', accent: 'British' },
    { t: 230, cs: 'AUA48T', tel: 'Austrian', type: 'DH8D', perf: 'prop', route: ['WIL', 'MEL', 'TOR'], fl: 190, spd: 240, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'echo', accent: 'Austrian German' },
    { t: 330, cs: 'BAW6RT', tel: 'Speedbird', type: 'A20N', perf: 'jet', route: ['NOR', 'VAD', 'MEL', 'TOR'], fl: 310, spd: 290, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'sage', accent: 'British' },
    { t: 400, cs: 'QTR29C', tel: 'Qatari', type: 'A332', perf: 'jet', route: ['OSK', 'VAD', 'MEL', 'TOR'], fl: 330, spd: 300, exitFl: 100, next: ['Tera Approach', '119.350'], voice: 'ballad', accent: 'Arabic' },
    // departure: comes up from the approach sector below TOR and climbs north against the arrivals
    { t: 300, cs: 'RYR7UA', tel: 'Ryanair', type: 'B738', perf: 'jet', route: ['TOR', 'MEL', 'VAD', 'NOR'], fl: 110, spd: 270, exitFl: 270, next: ['Rhine Radar', '132.400'], voice: 'alloy', accent: 'Irish' },
  ],
};
