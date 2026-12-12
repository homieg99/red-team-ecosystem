'use strict';
/* Prints the launch banner to the terminal before Electron starts. */
const R = '\x1b[38;5;196m';
const D = '\x1b[38;5;88m';
const W = '\x1b[97m';
const X = '\x1b[0m';

const art = [
  ' ____  _____ ____    _____ _____    _    __  __ ',
  '|  _ \\| ____|  _ \\  |_   _| ____|  / \\  |  \\/  |',
  '| |_) |  _| | | | |   | | |  _|   / _ \\ | |\\/| |',
  '|  _ <| |___| |_| |   | | | |___ / ___ \\| |  | |',
  '|_| \\_\\_____|____/    |_| |_____/_/   \\_\\_|  |_|',
];

const lines = [
  '',
  ...art.map((l) => `${R}${l}${X}`),
  `${D}          E C O S Y S T E M  ·  authorized testing only${X}`,
  '',
  `${W}  "At any time, at any place, our snipers can drop you. ${R}Have a nice day.${W}"${X}`,
  '',
];

console.log(lines.join('\n'));
