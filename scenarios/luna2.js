// LUNA 2: a grid of four airways (two east-west, two north-south) crossing at KIR, LIX, MAV and DEX.
// No hub: conflicts happen at four different crossing points, plus an overtake on the northern airway.
export default {
  id: 'luna2',
  name: 'LUNA 2',
  level: 'medium',
  brief: 'Four airways cross at KIR, LIX, MAV and DEX. Three crossings are set up to conflict (KIR, DEX, LIX), and the fast WZZ jet catches the slow MTL turboprop on the same airway and level. Climbs and descents through other traffic levels.',
  station: 'Luna Radar',
  freq: '131.900',
  radius: 45,
  fixes: {
    AMO: [-43, 12], KIR: [-12, 12], LIX: [12, 12], ESA: [43, 12],
    BRU: [-43, -12], MAV: [-12, -12], DEX: [12, -12], FIN: [43, -12],
    GOR: [-12, 43], HUL: [-12, -43], JAS: [12, 43], NEB: [12, -43],
  },
  airways: [['AMO', 'KIR', 'LIX', 'ESA'], ['BRU', 'MAV', 'DEX', 'FIN'], ['GOR', 'KIR', 'MAV', 'HUL'], ['JAS', 'LIX', 'DEX', 'NEB']],
  flights: [
    // KIR: southbound KLM and eastbound MTL reach KIR together at FL230; WZZ then catches MTL near LIX
    { t: 130, cs: 'KLM62T', tel: 'KLM', type: 'B738', perf: 'jet', route: ['GOR', 'KIR', 'MAV', 'HUL'], fl: 230, spd: 290, exitFl: 250, next: ['Vienna Radar', '134.440'], voice: 'echo', accent: 'Dutch' },
    { t: 0, cs: 'MTL815', tel: 'Mitavia', type: 'SF34', perf: 'prop', route: ['AMO', 'KIR', 'LIX', 'ESA'], fl: 230, spd: 230, exitFl: 230, next: ['Warsaw Control', '134.175'], voice: 'verse', accent: 'Latvian' },
    { t: 320, cs: 'WZZ4410', tel: 'Wizzair', type: 'A21N', perf: 'jet', route: ['AMO', 'KIR', 'LIX', 'ESA'], fl: 230, spd: 310, exitFl: 350, next: ['Warsaw Control', '134.175'], voice: 'ash', accent: 'Hungarian' },
    // DEX: northbound EWG climbing vs westbound SWR
    { t: 60, cs: 'EWG7HC', tel: 'Eurowings', type: 'A320', perf: 'jet', route: ['NEB', 'DEX', 'LIX', 'JAS'], fl: 270, spd: 280, exitFl: 290, next: ['Prague Radar', '127.125'], voice: 'onyx', accent: 'German' },
    { t: 60, cs: 'SWR18M', tel: 'Swiss', type: 'BCS3', perf: 'jet', route: ['FIN', 'DEX', 'MAV', 'BRU'], fl: 270, spd: 290, exitFl: 250, next: ['Munich Radar', '129.100'], voice: 'sage', accent: 'Swiss German' },
    // LIX: westbound THY and southbound SAS at FL360, both must descend
    { t: 200, cs: 'THY5RV', tel: 'Turkish', type: 'A321', perf: 'jet', route: ['ESA', 'LIX', 'KIR', 'AMO'], fl: 360, spd: 300, exitFl: 300, next: ['Munich Radar', '129.100'], voice: 'ballad', accent: 'Turkish' },
    { t: 240, cs: 'SAS1KD', tel: 'Scandinavian', type: 'A20N', perf: 'jet', route: ['JAS', 'LIX', 'DEX', 'NEB'], fl: 360, spd: 290, exitFl: 340, next: ['Budapest Control', '133.200'], voice: 'coral', accent: 'Swedish' },
  ],
};
