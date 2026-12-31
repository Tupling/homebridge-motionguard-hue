'use strict';
const { enroll } = require('../lib/ring-provider');
const fs = require('node:fs');
try {
  if (!process.argv[2]) throw Error('Homebridge storage path required.');
  enroll(process.argv[2], fs.readFileSync(0, 'utf8').trim());
  console.log('Separate Ring credential enrolled. Token was not displayed.');
} catch {
  console.error('Enrollment failed. Check private directory permissions, input, and whether a token already exists.');
  process.exitCode = 1;
}
