// The Pages Functions compiler cannot parse JSON import attributes.
// Use the same checked-in roster in Node and the bundled Worker.
module.exports = require('../data/melbourne-2027.json');
