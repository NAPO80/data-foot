'use strict';
// Reconstruit data/matches.json depuis le cache local (aucun téléchargement).
const { rebuild } = require('../lib/update');
console.log(rebuild(console.log));
