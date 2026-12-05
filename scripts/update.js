'use strict';
const { loadEnv } = require('../lib/util');
loadEnv();
require('../lib/update').runUpdate().then(() => process.exit(0)).catch(e => { console.error('Erreur :', e.message); process.exit(1); });
