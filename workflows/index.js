'use strict';

const briefing = require('./briefing');
const url_digest = require('./url_digest');
const vendor_diligence = require('./vendor_diligence');
const fast_audit = require('./fast_audit');

module.exports = Object.freeze({
  briefing,
  url_digest,
  vendor_diligence,
  fast_audit
});
