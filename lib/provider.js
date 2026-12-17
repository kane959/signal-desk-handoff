'use strict';

const { randomInt } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

class Declined extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

function priceUnits(price) {
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  const units = Math.round(price * 10000);
  return Number.isSafeInteger(units) && Math.abs(price * 10000 - units) < 1e-7 ? units : null;
}

// Local fixture only. 202-555-0100 through 0199 are fictional numbers.
async function previewProvider() {
  await delay(40);
  return {
    phone: '+120255501' + String(randomInt(100)).padStart(2, '0'),
    expires: Date.now() + 20 * 60000,
    cost: 0,
    ref: null
  };
}

async function previewCatalog() {
  return [
    { code: 'aa', name: '示例套餐 A' },
    { code: 'bb', name: '示例套餐 B' }
  ];
}

module.exports = { Declined, priceUnits, previewProvider, previewCatalog };
